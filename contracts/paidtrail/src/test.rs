extern crate std;

use super::*;
use soroban_sdk::testutils::{
    storage::Persistent as _, Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke,
};
use soroban_sdk::{Event as _, IntoVal, Val, Vec};

const NOW: u64 = 1_800_000_000;
const DAYS_90: u64 = 7_776_000;

struct Setup {
    env: Env,
    id: Address,
    client: PaidtrailClient<'static>,
    payer: Address,
    payee: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.ledger().set_timestamp(NOW);
    let id = env.register(Paidtrail, ());
    let client = PaidtrailClient::new(&env, &id);
    let payer = Address::generate(&env);
    let payee = Address::generate(&env);
    env.mock_all_auths();
    Setup {
        env,
        id,
        client,
        payer,
        payee,
    }
}

fn hash(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

/// Replaces "everyone signs" with "only `signer` signs this one call".
fn only_signed_by(s: &Setup, signer: &Address, fn_name: &str, args: Vec<Val>) {
    s.env.mock_auths(&[MockAuth {
        address: signer,
        invoke: &MockAuthInvoke {
            contract: &s.id,
            fn_name,
            args,
            sub_invokes: &[],
        },
    }]);
}

#[test]
fn confirm_stores_period() {
    let s = setup();
    assert_eq!(s.client.get_confirmation(&s.payer, &s.payee), None);
    s.client.confirm(&s.payer, &s.payee, &(NOW - 100), &NOW);
    assert_eq!(
        s.client.get_confirmation(&s.payer, &s.payee),
        Some(Confirmation {
            since: NOW - 100,
            until: NOW,
            confirmed_at: NOW
        })
    );
    // The reverse direction is a different claim.
    assert_eq!(s.client.get_confirmation(&s.payee, &s.payer), None);
}

#[test]
fn confirm_replaces_earlier() {
    let s = setup();
    s.client
        .confirm(&s.payer, &s.payee, &(NOW - 100), &(NOW - 50));
    s.env.ledger().set_timestamp(NOW + 10);
    s.client
        .confirm(&s.payer, &s.payee, &(NOW - 100), &(NOW + 10));
    assert_eq!(
        s.client.get_confirmation(&s.payer, &s.payee),
        Some(Confirmation {
            since: NOW - 100,
            until: NOW + 10,
            confirmed_at: NOW + 10
        })
    );
}

#[test]
fn confirm_rejects_self() {
    let s = setup();
    assert_eq!(
        s.client.try_confirm(&s.payer, &s.payer, &(NOW - 1), &NOW),
        Err(Ok(Error::InvalidParties))
    );
}

#[test]
fn confirm_rejects_bad_period() {
    let s = setup();
    assert_eq!(
        s.client.try_confirm(&s.payer, &s.payee, &NOW, &(NOW - 1)),
        Err(Ok(Error::InvalidPeriod))
    );
    assert_eq!(
        s.client.try_confirm(&s.payer, &s.payee, &NOW, &(NOW + 1)),
        Err(Ok(Error::InvalidPeriod))
    );
    s.client.confirm(&s.payer, &s.payee, &NOW, &NOW);
}

#[test]
fn confirm_needs_payer_signature() {
    let s = setup();
    let args = (s.payer.clone(), s.payee.clone(), NOW - 1, NOW).into_val(&s.env);
    only_signed_by(&s, &s.payee, "confirm", args);
    assert!(s
        .client
        .try_confirm(&s.payer, &s.payee, &(NOW - 1), &NOW)
        .is_err());
    assert_eq!(s.client.get_confirmation(&s.payer, &s.payee), None);

    let args = (s.payer.clone(), s.payee.clone(), NOW - 1, NOW).into_val(&s.env);
    only_signed_by(&s, &s.payer, "confirm", args);
    s.client.confirm(&s.payer, &s.payee, &(NOW - 1), &NOW);
    assert!(s.client.get_confirmation(&s.payer, &s.payee).is_some());
}

#[test]
fn withdraw_removes() {
    let s = setup();
    s.client.confirm(&s.payer, &s.payee, &(NOW - 1), &NOW);
    s.client.withdraw(&s.payer, &s.payee);
    assert_eq!(s.client.get_confirmation(&s.payer, &s.payee), None);
}

#[test]
fn withdraw_missing() {
    let s = setup();
    assert_eq!(
        s.client.try_withdraw(&s.payer, &s.payee),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn withdraw_needs_payer_signature() {
    let s = setup();
    s.client.confirm(&s.payer, &s.payee, &(NOW - 1), &NOW);
    let args = (s.payer.clone(), s.payee.clone()).into_val(&s.env);
    only_signed_by(&s, &s.payee, "withdraw", args);
    assert!(s.client.try_withdraw(&s.payer, &s.payee).is_err());
    assert!(s.client.get_confirmation(&s.payer, &s.payee).is_some());
}

#[test]
fn publish_stores_record() {
    let s = setup();
    let h = hash(&s.env, 1);
    assert_eq!(s.client.get_statement(&s.payee, &h), None);
    s.client.publish(&s.payee, &h, &(NOW + 60));
    assert_eq!(
        s.client.get_statement(&s.payee, &h),
        Some(StatementRecord {
            published_at: NOW,
            expires_at: NOW + 60,
            cancelled: false
        })
    );
}

#[test]
fn publish_expiry_limits() {
    let s = setup();
    let h = hash(&s.env, 1);
    for bad in [NOW, NOW + DAYS_90 + 1, u64::MAX] {
        assert_eq!(
            s.client.try_publish(&s.payee, &h, &bad),
            Err(Ok(Error::InvalidExpiry))
        );
    }
    s.client.publish(&s.payee, &h, &(NOW + DAYS_90));
    s.client.publish(&s.payee, &hash(&s.env, 2), &(NOW + 1));
}

#[test]
fn publish_twice() {
    let s = setup();
    let h = hash(&s.env, 1);
    s.client.publish(&s.payee, &h, &(NOW + 60));
    assert_eq!(
        s.client.try_publish(&s.payee, &h, &(NOW + 60)),
        Err(Ok(Error::AlreadyPublished))
    );
    // Cancelling must not make room for publishing the same statement again.
    s.client.cancel(&s.payee, &h);
    assert_eq!(
        s.client.try_publish(&s.payee, &h, &(NOW + 60)),
        Err(Ok(Error::AlreadyPublished))
    );
    s.client.publish(&s.payer, &h, &(NOW + 60));
}

#[test]
fn publish_needs_owner_signature() {
    let s = setup();
    let h = hash(&s.env, 1);
    let args = (s.payee.clone(), h.clone(), NOW + 60).into_val(&s.env);
    only_signed_by(&s, &s.payer, "publish", args);
    assert!(s.client.try_publish(&s.payee, &h, &(NOW + 60)).is_err());
    assert_eq!(s.client.get_statement(&s.payee, &h), None);
}

#[test]
fn cancel_keeps_record() {
    let s = setup();
    let h = hash(&s.env, 1);
    s.client.publish(&s.payee, &h, &(NOW + 60));
    s.client.cancel(&s.payee, &h);
    s.client.cancel(&s.payee, &h);
    assert_eq!(
        s.client.get_statement(&s.payee, &h),
        Some(StatementRecord {
            published_at: NOW,
            expires_at: NOW + 60,
            cancelled: true
        })
    );
}

#[test]
fn cancel_missing() {
    let s = setup();
    assert_eq!(
        s.client.try_cancel(&s.payee, &hash(&s.env, 1)),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn cancel_needs_owner_signature() {
    let s = setup();
    let h = hash(&s.env, 1);
    s.client.publish(&s.payee, &h, &(NOW + 60));
    let args = (s.payee.clone(), h.clone()).into_val(&s.env);
    only_signed_by(&s, &s.payer, "cancel", args);
    assert!(s.client.try_cancel(&s.payee, &h).is_err());
    assert!(!s.client.get_statement(&s.payee, &h).unwrap().cancelled);
}

#[test]
fn writes_extend_lifetime() {
    let s = setup();
    let h = hash(&s.env, 1);
    s.client.confirm(&s.payer, &s.payee, &(NOW - 1), &NOW);
    s.client.publish(&s.payee, &h, &(NOW + 60));
    s.env.as_contract(&s.id, || {
        let store = s.env.storage().persistent();
        let max = s.env.storage().max_ttl();
        assert_eq!(
            store.get_ttl(&Key::Confirm(s.payer.clone(), s.payee.clone())),
            max
        );
        assert_eq!(
            store.get_ttl(&Key::Statement(s.payee.clone(), h.clone())),
            max
        );
    });
}

#[test]
fn writes_emit_events() {
    let s = setup();
    let h = hash(&s.env, 1);
    s.client.confirm(&s.payer, &s.payee, &(NOW - 1), &NOW);
    let e = Confirmed {
        payer: s.payer.clone(),
        payee: s.payee.clone(),
        since: NOW - 1,
        until: NOW,
    };
    assert_eq!(s.env.events().all(), std::vec![e.to_xdr(&s.env, &s.id)]);

    s.client.withdraw(&s.payer, &s.payee);
    let e = Withdrawn {
        payer: s.payer.clone(),
        payee: s.payee.clone(),
    };
    assert_eq!(s.env.events().all(), std::vec![e.to_xdr(&s.env, &s.id)]);

    s.client.publish(&s.payee, &h, &(NOW + 60));
    let e = Published {
        owner: s.payee.clone(),
        hash: h.clone(),
        expires_at: NOW + 60,
    };
    assert_eq!(s.env.events().all(), std::vec![e.to_xdr(&s.env, &s.id)]);

    s.client.cancel(&s.payee, &h);
    let e = Cancelled {
        owner: s.payee.clone(),
        hash: h,
    };
    assert_eq!(s.env.events().all(), std::vec![e.to_xdr(&s.env, &s.id)]);
}
