use vengine_core::srt::{Format, format_timestamp, split};

#[test]
fn rounds_before_splitting_time_fields() {
    assert_eq!(
        format_timestamp(999.6, Format::Srt).unwrap(),
        "00:00:01,000"
    );
    assert_eq!(
        format_timestamp(3599999.6, Format::Vtt).unwrap(),
        "01:00:00.000"
    );
    for ms in [-0.1, f64::NAN, f64::INFINITY] {
        assert!(format_timestamp(ms, Format::Srt).is_err());
    }
}

#[test]
fn prefers_breaks_at_the_language_threshold_without_cutting_words() {
    for (language, min, max) in [
        ("ko-KR", 20, 30),
        ("ja", 20, 30),
        ("zh", 20, 30),
        ("en", 30, 45),
    ] {
        let prefix = "가".repeat(min - 1) + ",";
        let text = format!("{prefix} next {}", "a".repeat(max - min));
        assert_eq!(split(&text, language)[0], prefix);
        let early = "가".repeat(min - 2) + ",";
        let text = format!("{early} next {}", "a".repeat(max - min));
        assert_eq!(split(&text, language)[0], format!("{early} next"));
        let limit = "a".repeat(max - 2) + " b";
        assert_eq!(split(&limit, language), [limit.as_str()]);
        let overflow = format!("{limit} c");
        assert_eq!(split(&overflow, language), [limit.as_str(), "c"]);
        let long = "나".repeat(max + 1);
        assert_eq!(split(&long, language), [long.as_str()]);
    }
}
