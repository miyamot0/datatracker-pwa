#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{webview::NewWindowResponse, Url, WebviewWindowBuilder};

fn is_allowed_navigation(url: &Url, dev: bool) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }

    url.scheme() == "http"
        && ((url.host_str() == Some("tauri.localhost") && url.port().is_none())
            || (dev && url.host_str() == Some("127.0.0.1") && url.port() == Some(1420)))
}

fn main() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .setup(|app| {
            let config = app
                .config()
                .app
                .windows
                .first()
                .ok_or("missing main window configuration")?;
            WebviewWindowBuilder::from_config(app, config)?
                .on_navigation(|url| is_allowed_navigation(url, cfg!(dev)))
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to run DataTracker Desktop");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_is_limited_to_exact_application_origin() {
        for allowed in [
            "http://tauri.localhost/",
            "http://tauri.localhost/#/settings",
        ] {
            assert!(is_allowed_navigation(&Url::parse(allowed).unwrap(), false));
        }
        for blocked in [
            "https://tauri.localhost/",
            "http://tauri.localhost:8080/",
            "http://tauri.localhost.example/",
            "http://user@tauri.localhost/",
            "http://127.0.0.1:1420/",
            "https://example.org/",
            "file:///C:/test",
            "javascript:alert(1)",
        ] {
            assert!(
                !is_allowed_navigation(&Url::parse(blocked).unwrap(), false),
                "{blocked}"
            );
        }
    }

    #[test]
    fn development_allows_only_the_configured_vite_origin() {
        assert!(is_allowed_navigation(
            &Url::parse("http://127.0.0.1:1420/").unwrap(),
            true
        ));
        for blocked in ["http://127.0.0.1:1421/", "http://localhost:1420/"] {
            assert!(!is_allowed_navigation(&Url::parse(blocked).unwrap(), true));
        }
    }
}
