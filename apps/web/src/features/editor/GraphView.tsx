// SPDX-License-Identifier: Apache-2.0
import {
  activePath,
  connect,
  suggestKind,
  updateSection,
} from '@musical-sketch/arrangement-engine';
import type { Connection, Section, SectionId } from '@musical-sketch/shared-types';
import { cx } from '@musical-sketch/ui';
import {
  Background,
  BaseEdge,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  getBezierPath,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  useViewportStore,
  type Connection as FlowConnection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChordText, useKeyName, useNotation } from '../../components/chord';
import { useGlance } from '../../playback/player';
import { edit, select, useEditor } from '../../store/editor';

type SectionNode = Node<
  { section: Section; steps: number[]; current: boolean; selected: boolean },
  'section'
>;
type RouteEdge = Edge<{ connection: Connection; onPath: boolean; selected: boolean }, 'route'>;

function SectionCard({ data }: NodeProps<SectionNode>) {
  const { t } = useTranslation();
  const { section, steps, current, selected } = data;
  const doc = useEditor((s) => s.doc);
  const keyName = useKeyName();
  const options = useNotation(
    section.key ?? doc?.key ?? { tonic: { letter: 'C', accidental: 0 }, mode: 'major' },
  );
  const chords = section.events.filter((e) => e.kind === 'chord');
  return (
    <div
      className={cx(
        'w-[200px] overflow-hidden rounded-lg border bg-panel text-left shadow-sm',
        selected ? 'border-ink ring-2 ring-ink' : 'border-line',
        current && 'ring-3 ring-playhead',
      )}
    >
      <Handle type="target" position={Position.Left} />
      <div
        className="flex items-baseline justify-between gap-2 px-3 py-1.5"
        style={{ background: `var(--kind-${section.kind})` }}
      >
        <strong className="truncate font-display text-base">{section.name}</strong>
        {steps.length > 0 && (
          <span className="shrink-0 text-xs font-semibold tabular-nums">
            {t('graph.plays', { order: steps.map((n) => n + 1).join(', ') })}
          </span>
        )}
      </div>
      <div className="px-3 py-2">
        <div className="flex h-6 gap-2.5 overflow-hidden text-base">
          {chords.slice(0, 5).map((e) => (
            <ChordText key={e.id} chord={e.chord} options={options} />
          ))}
          {chords.length === 0 && <span className="text-sm text-muted">{t('graph.noChords')}</span>}
        </div>
        <div className="mt-1 truncate text-xs text-muted">
          {t('section.bars', { count: section.measures })}
          {section.key && ` · ${keyName(section.key)}`}
        </div>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function RouteLine(props: EdgeProps<RouteEdge>) {
  const { t } = useTranslation();
  const { sourceX, sourceY, targetX, targetY, data, markerEnd } = props;
  if (!data) return null;
  const { connection, onPath, selected } = data;
  const back = connection.kind === 'repeat' || connection.kind === 'return';
  let path: string;
  let x: number;
  let y: number;
  if (back) {
    // Back edges arc over the top, so they never hide behind the forward line.
    const top = Math.min(sourceY, targetY) - 70 - Math.abs(sourceX - targetX) * 0.08;
    path = `M${sourceX},${sourceY} C${sourceX + 70},${top} ${targetX - 70},${top} ${targetX},${targetY}`;
    x = (sourceX + targetX) / 2;
    y = (sourceY + targetY) / 8 + (top * 3) / 4;
  } else {
    [path, x, y] = getBezierPath(props);
  }
  const name =
    connection.label || (connection.kind === 'next' ? '' : t(`connection.${connection.kind}`));
  const label = connection.times === null ? name : `${name} ×${connection.times}`;
  return (
    <BaseEdge
      path={path}
      labelX={x}
      labelY={y}
      label={label || undefined}
      labelStyle={{ fill: 'var(--ink)', fontSize: 12, fontWeight: 600 }}
      labelBgStyle={{ fill: 'var(--panel)', stroke: 'var(--line)' }}
      labelBgPadding={[6, 3]}
      labelBgBorderRadius={4}
      markerEnd={markerEnd}
      interactionWidth={28}
      style={{
        stroke: selected ? 'var(--playhead)' : onPath ? 'var(--ink)' : 'var(--muted)',
        strokeWidth: onPath || selected ? 2.5 : 1.5,
        strokeDasharray: connection.kind === 'branch' ? '7 5' : back ? '2 4' : undefined,
        opacity: onPath || selected ? 1 : 0.7,
      }}
    />
  );
}

const nodeTypes = { section: SectionCard };
const edgeTypes = { route: RouteLine };

const FIT = { padding: '32px', maxZoom: 1 } as const;

/** Keeps the whole graph in view while the pane changes size. */
function KeepFitted() {
  const { fitView } = useReactFlow();
  const measured = useNodesInitialized();
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  useEffect(() => {
    if (measured && width && height) void fitView(FIT);
  }, [fitView, measured, width, height]);
  return null;
}

export function GraphView({ onConnectError }: { onConnectError: (message: string) => void }) {
  const { t } = useTranslation();
  // Until someone pans or zooms, the view belongs to us.
  const [moved, setMoved] = useState(false);
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const playing = useGlance();
  const currentId = playing?.location.item.section.id;

  const derived = useMemo(() => {
    if (!doc) return { nodes: [], edges: [] };
    const { steps } = activePath(doc);
    const selectedId =
      selection?.type === 'section'
        ? selection.id
        : selection?.type === 'event'
          ? selection.sectionId
          : null;
    const names = new Map(doc.sections.map((s) => [s.id, s.name]));
    const nodes = doc.sections.map((section): SectionNode => ({
      id: section.id,
      type: 'section',
      position: section.layout,
      ariaLabel: t('graph.sectionLabel', { name: section.name, bars: section.measures }),
      data: {
        section,
        steps: steps.flatMap((s, i) => (s.sectionId === section.id ? [i] : [])),
        current: section.id === currentId,
        selected: section.id === selectedId,
      },
    }));
    const edges = doc.connections.map((connection): RouteEdge => {
      const selected = selection?.type === 'connection' && selection.id === connection.id;
      const onPath = steps.some((s) => s.via === connection.id);
      return {
        id: connection.id,
        type: 'route',
        source: connection.from,
        target: connection.to,
        ariaLabel: t('graph.linkLabel', {
          kind: t(`connection.${connection.kind}`),
          from: names.get(connection.from),
          to: names.get(connection.to),
        }),
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: selected ? 'var(--playhead)' : onPath ? 'var(--ink)' : 'var(--muted)',
        },
        data: { connection, onPath, selected },
      };
    });
    return { nodes, edges };
  }, [doc, selection, currentId, t]);

  // React Flow owns transient drag positions; the document gets the final one.
  const [nodes, setNodes, applyChanges] = useNodesState<SectionNode>(derived.nodes);
  useEffect(() => {
    setNodes((old) =>
      derived.nodes.map((n) => ({ ...n, measured: old.find((o) => o.id === n.id)?.measured })),
    );
  }, [derived.nodes, setNodes]);

  if (!doc) return null;
  const sectionId = (id: string) => doc.sections.find((s) => s.id === id)?.id;

  const onConnect = ({ source, target }: FlowConnection) => {
    const [from, to] = [sectionId(source), sectionId(target)];
    if (!from || !to) return;
    const result = connect(doc, from, to, suggestKind(doc, from, to));
    if (!result.ok) return onConnectError(t(`connectError.${result.error}`));
    edit(() => result.doc);
    select({ type: 'connection', id: result.connection.id });
  };
  const place = (id: SectionId, x: number, y: number) =>
    edit((d) => updateSection(d, id, { layout: { x: Math.round(x), y: Math.round(y) } }));

  return (
    <ReactFlow
      nodes={nodes}
      edges={derived.edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={(changes) => {
        applyChanges(changes);
        for (const change of changes) {
          // Enter/Space on a focused node, or a click.
          if (change.type === 'select' && change.selected) {
            const id = sectionId(change.id);
            if (id) select({ type: 'section', id });
          }
        }
      }}
      onNodeDragStop={(_, __, dragged) => {
        for (const node of dragged) {
          const section = doc.sections.find((s) => s.id === node.id);
          const { x, y } = node.position;
          if (section && (section.layout.x !== x || section.layout.y !== y))
            place(section.id, x, y);
        }
      }}
      onEdgesChange={(changes) => {
        for (const change of changes) {
          if (change.type !== 'select' || !change.selected) continue;
          const connection = doc.connections.find((c) => c.id === change.id);
          if (connection) select({ type: 'connection', id: connection.id });
        }
      }}
      onConnect={onConnect}
      onPaneClick={() => select(null)}
      deleteKeyCode={null}
      multiSelectionKeyCode={null}
      minZoom={0.2}
      maxZoom={1.6}
      // Moves made by code have no event.
      onMoveStart={(event) => {
        if (event) setMoved(true);
      }}
      aria-label={t('graph.title')}
    >
      <Background gap={26} color="var(--line)" />
      <Controls showInteractive={false} fitViewOptions={FIT} />
      {!moved && <KeepFitted />}
    </ReactFlow>
  );
}
