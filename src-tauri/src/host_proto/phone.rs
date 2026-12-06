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
    /// This host hears voice messages (C3): an older one says nothing, and the app does not offer it.
    #[serde(default)]
    pub voice: bool,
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
    /// Voice messages (C3): none until the user names their whisper.cpp. Left out when none, so a host older than C3 still takes the rest.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voice: Option<PhoneVoice>,
}

/// The user's own whisper.cpp: absolute paths of `whisper-cli` and of a model, the language (`auto` or a code like `vi`), and an ffmpeg
/// for the clips ikeTerm cannot decode itself.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PhoneVoice {
    pub whisper: String,
    pub model: String,
    pub language: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ffmpeg: Option<String>,
}

/// The phone page (Phase 7, docs/p7-phone-web-spec.md; Linear IKE-191): what the Desktop reads of it.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhoneWebState {
    pub enabled: bool,
    /// The port listens now, on 127.0.0.1 (`tailscale serve` forwards to it).
    pub running: bool,
    pub port: Option<u16>,
    /// The user turned on the home network (plain http: read and chat only).
    #[serde(default)]
    pub lan: bool,
    /// Where it listens on the home network now, `192.168.1.5:47823`.
    #[serde(default)]
    pub lan_address: Option<String>,
    /// Shown while a pairing waits (10 minutes); the user types it on the phone.
    pub pairing_code: Option<String>,
    /// The `*.ts.net` name the page is reached by through `tailscale serve`, if the user gave one.
    pub ts_name: Option<String>,
    pub devices: Vec<PhoneDeviceInfo>,
    pub error: Option<String>,
    /// This host lets a phone approve with a PIN (D2); an older one leaves it out, and the Desktop then shows none of it.
    #[serde(default)]
    pub approvals: bool,
    #[serde(default)]
    pub pin_set: bool,
    /// Five wrong PINs: no phone approves until the Desktop unlocks it.
    #[serde(default)]
    pub pin_locked: bool,
    /// Approving is allowed from the home network too, at the address it listens on now. It turns off when that address changes.
    #[serde(default)]
    pub lan_approve: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhoneDeviceInfo {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub last_seen: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PhoneWebSet {
    #[serde(default)]
    pub ts_name: Option<String>,
    /// Listen on the home network too; absent: as it was.
    #[serde(default)]
    pub lan: Option<bool>,
    /// 6 to 12 digits; empty: no PIN, so no phone approves. Absent: as it was. Never sent when absent: a host before D2 refuses a field it
    /// does not know (`deny_unknown_fields`), and saving the tailnet name there must still work.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pin: Option<String>,
    /// Approve from the home network too, at the address it listens on now (plain http); absent: as it was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lan_approve: Option<bool>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct PhoneWebRevoke {
    pub device: String,
}
