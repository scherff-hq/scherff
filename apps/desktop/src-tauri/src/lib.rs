use std::sync::Mutex;
use tauri::{AppHandle, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

const KEYCHAIN_SERVICE: &str = "com.scherffhq.desktop";

fn entry(key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, key).map_err(|error| error.to_string())
}

#[tauri::command]
fn secret_get(key: String) -> Result<Option<String>, String> {
    match entry(&key)?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn secret_set(key: String, value: String) -> Result<(), String> {
    entry(&key)?
        .set_password(&value)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn secret_delete(key: String) -> Result<(), String> {
    match entry(&key)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[derive(Default)]
struct PendingUpdate {
    found: Mutex<Option<Update>>,
    bytes: Mutex<Option<Vec<u8>>>,
}

fn updates_configured(app: &AppHandle) -> bool {
    app.config().plugins.0.contains_key("updater")
}

fn update_target() -> Result<String, String> {
    if std::env::consts::OS != "macos" {
        return Err(format!(
            "updates are not available on {}",
            std::env::consts::OS
        ));
    }
    Ok(format!("darwin-{}", std::env::consts::ARCH))
}

fn update_endpoint(origin: &str) -> Result<Url, String> {
    let target = update_target()?;
    Url::parse(&format!(
        "{}/ota/desktop/{target}/latest.json",
        origin.trim_end_matches('/')
    ))
    .map_err(|error| error.to_string())
}

#[tauri::command]
async fn update_check(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
    origin: String,
) -> Result<Option<String>, String> {
    if !updates_configured(&app) {
        return Ok(None);
    }
    let update = app
        .updater_builder()
        .endpoints(vec![update_endpoint(&origin)?])
        .map_err(|error| error.to_string())?
        .build()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?;
    let version = update.as_ref().map(|found| found.version.clone());
    *pending.found.lock().map_err(|error| error.to_string())? = update;
    *pending.bytes.lock().map_err(|error| error.to_string())? = None;
    Ok(version)
}

#[tauri::command]
async fn update_download(pending: State<'_, PendingUpdate>) -> Result<(), String> {
    let update = pending
        .found
        .lock()
        .map_err(|error| error.to_string())?
        .clone()
        .ok_or("no update was found")?;
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|error| error.to_string())?;
    *pending.bytes.lock().map_err(|error| error.to_string())? = Some(bytes);
    Ok(())
}

#[tauri::command]
fn update_install(pending: State<'_, PendingUpdate>) -> Result<(), String> {
    let update = pending
        .found
        .lock()
        .map_err(|error| error.to_string())?
        .clone()
        .ok_or("no update was found")?;
    let bytes = pending
        .bytes
        .lock()
        .map_err(|error| error.to_string())?
        .take()
        .ok_or("the update was not downloaded")?;
    update.install(bytes).map_err(|error| error.to_string())
}

#[tauri::command]
fn app_restart(app: AppHandle) {
    app.restart();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(PendingUpdate::default())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_websocket::init())
        .setup(|app| {
            if updates_configured(app.handle()) {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            secret_get,
            secret_set,
            secret_delete,
            update_check,
            update_download,
            update_install,
            app_restart
        ])
        .run(tauri::generate_context!())
        .expect("error while running the Scherff desktop app");
}
