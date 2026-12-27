use serde_json::json;
use vengine_footage::validate_body;

#[test]
fn sync_points_are_bounded_and_cannot_retime_clip_audio() {
    let mut body = json!({"clip":"a.mp4","in":2,"out":3,"sync_points":[[0.3,0.25],[0.7,0.75]]});
    assert!(validate_body("footage", &body).is_empty());
    body["clip_audio"] = json!({"use":true});
    assert!(!validate_body("footage", &body).is_empty());
    body["clip_audio"] = json!({"use":false});
    for bad in [
        json!([[0.2, 0.2], [0.1, 0.1]]),
        json!([[0.5, 0.7]]),
        json!([[0.99, 0.9]]),
        json!([[0.2, 0.22], [0.3, 0.21]]),
        json!([[0, 0]]),
        json!([[1, 1]]),
        json!([[0.5]]),
    ] {
        body["sync_points"] = bad;
        assert!(!validate_body("footage", &body).is_empty(), "{body}");
    }
}
