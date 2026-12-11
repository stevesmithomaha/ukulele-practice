fn allow_bundled_url(url: &tauri::Url) -> bool {
    let scheme = url.scheme();
    if matches!(scheme, "tauri" | "asset" | "ipc" | "about" | "data" | "blob") {
        return true;
    }
    matches!(
        url.host_str(),
        Some("tauri.localhost") | Some("ipc.localhost") | Some("localhost")
    )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let window = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("Ukulele Practice")
            .inner_size(440.0, 900.0)
            .resizable(true)
            .on_navigation(|url| allow_bundled_url(url))
            .build()?;
            let _ = window;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Ukulele Practice");
}
