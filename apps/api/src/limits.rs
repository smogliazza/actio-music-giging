// SPDX-License-Identifier: Apache-2.0
//! In-process rate limits. One API process is the approved deployment, so no
//! shared store is needed yet.
use std::{net::IpAddr, num::NonZeroU32, time::Duration};

use governor::{DefaultKeyedRateLimiter, Quota, RateLimiter};
use uuid::Uuid;

use crate::error::{ApiError, ApiResult};

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Key {
    Ip(IpAddr),
    User(Uuid),
    Email(String),
}

pub struct Limits {
    pub auth: Limit,
    /// Per address, so that guessing one account's password from many IPs is slow too.
    pub login_email: Limit,
    pub mail: Limit,
    pub search: Limit,
    pub write: Limit,
    pub join: Limit,
    pub socket: Limit,
}

pub struct Limit(DefaultKeyedRateLimiter<Key>);

impl Limit {
    fn new(burst: u32, period: Duration, scale: u32) -> Self {
        let burst = NonZeroU32::new(burst.saturating_mul(scale)).unwrap_or(NonZeroU32::MIN);
        let quota = Quota::with_period(period / burst.get()).unwrap_or(Quota::per_second(burst));
        Self(RateLimiter::keyed(quota.allow_burst(burst)))
    }
    pub fn check(&self, key: Key) -> ApiResult<()> {
        self.0.check_key(&key).map_err(|_| ApiError::RateLimited)
    }
}

impl Limits {
    pub fn new(scale: u32) -> Self {
        let minutes = |n: u64| Duration::from_secs(60 * n);
        Self {
            auth: Limit::new(20, minutes(1), scale),
            login_email: Limit::new(10, minutes(10), scale),
            mail: Limit::new(5, minutes(60), scale),
            search: Limit::new(60, minutes(1), scale),
            write: Limit::new(120, minutes(1), scale),
            join: Limit::new(20, minutes(1), scale),
            socket: Limit::new(30, minutes(1), scale),
        }
    }

    /// Drops idle entries so that memory does not grow with every visitor.
    pub fn sweep(&self) {
        for limit in [&self.auth, &self.login_email, &self.mail, &self.search, &self.write, &self.join, &self.socket] {
            limit.0.retain_recent();
        }
    }
}
