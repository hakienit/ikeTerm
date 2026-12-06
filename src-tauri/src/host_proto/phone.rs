//! The phone bot (Phase 7, docs/p7-phone-bot-spec.md; Linear IKE-186): what the Desktop asks and reads of it.
use super::msg::{LimitsArg, PermissionsArg};
use serde::{Deserialize, Serialize};

/// Starts pairing: the host opens a DM with this Discord account (its numeric id) and waits for the code that is shown in the app.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhonePair {
    pub user_id: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PhoneEnable {
    pub enabled: bool,
}

/// How the bot stands. `pairing_code` is there only while a pairing waits (10 minutes); the user types it to the bot in the DM.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhoneState {
    /// A bot token is saved in the Keychain.
    pub token: bool,
    pub paired: bool,
    pub user_id: Option<String>,
    pub enabled: bool,
    /// The poll thread is running now.
    pub running: bool,
    pub pairing_code: Option<String>,
    /// What stopped it last (the token is refused, no DM could be opened); cleared by the next start.
    pub error: Option<String>,
}

/// How a run the user approves on the phone starts: the same as the Run workflow dialog's, chosen once in the app (the phone has no dialog).
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PhoneStart {
    #[serde(default)]
    pub permissions: Option<PermissionsArg>,
    #[serde(default)]
    pub limits: Option<LimitsArg>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
}

/// What the phone may ask for: the folders a Task or a run may be in (the host does not know the repos the app opened), and how a run starts.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PhoneProfile {
    #[serde(default)]
    pub dirs: Vec<String>,
    #[serde(default)]
    pub start: PhoneStart,
}
