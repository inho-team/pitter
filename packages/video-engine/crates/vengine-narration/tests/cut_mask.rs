use vengine_narration::{
    cut_mask::{Audio, Signals, Video, evaluate, protected, reference},
    pause_map::{Gap, Plan},
};

#[test]
fn protected_beats_survive_symmetric_cuts() -> Result<(), &'static str> {
    let signals = Signals {
        audio: &[Audio {
            channels: 1,
            blocks: &[
                &[0],
                &[0],
                &[i16::MIN],
                &[20000],
                &[0],
                &[0],
                &[0],
                &[30000],
                &[0],
                &[30000],
            ],
        }],
        video: Some(Video {
            width: 1,
            height: 1,
            frames: &[
                &[0],
                &[0],
                &[255],
                &[255],
                &[0],
                &[0],
                &[0],
                &[0],
                &[0],
                &[255],
            ],
        }),
        ..Default::default()
    };
    let mask = evaluate("and(audio(0.5), not(blackdetect()))", &signals)?;
    let beats = protected(&mask)?;
    assert_eq!(beats, [Gap { first: 2, end: 4 }, Gap { first: 9, end: 10 }]);
    let plan = Plan::new(
        &[Gap { first: 1, end: 5 }, Gap { first: 5, end: 9 }],
        &beats,
        10,
        2,
        1,
    )?;
    assert_eq!(plan.cuts(), [Gap { first: 6, end: 7 }]);
    Ok(())
}

#[test]
fn peaks_saturate_and_channels_select_only_their_samples() -> Result<(), &'static str> {
    let signals = Signals {
        audio: &[
            Audio {
                channels: 1,
                blocks: &[&[i16::MIN], &[32766], &[]],
            },
            Audio {
                channels: 2,
                blocks: &[&[0, 0, 0, i16::MIN], &[32767, 0]],
            },
        ],
        ..Default::default()
    };
    for channel in ["left", "right", "center", "all"] {
        assert_eq!(
            evaluate(&format!(r#"audio(1,0,"{channel}")"#), &signals)?,
            [true, false, false]
        );
    }
    assert_eq!(evaluate(r#"audio(1,1,"right")"#, &signals)?, [true, false]);
    assert_eq!(evaluate(r#"audio(1,1,"left")"#, &signals)?, [false, true]);
    assert!(evaluate(r#"audio(1,1,"center")"#, &signals).is_err());
    Ok(())
}

#[test]
fn different_lengths_use_declared_extent_in_both_orders() -> Result<(), &'static str> {
    let s = Signals {
        audio: &[Audio {
            channels: 1,
            blocks: &[&[9000], &[0]],
        }],
        subtitles: &["cat", "cats", "a cat"],
        ..Default::default()
    };
    for pair in [r#"audio(),word("cat")"#, r#"word("cat"),audio()"#] {
        assert_eq!(evaluate(&format!("or({pair})"), &s)?, [true, false, true]);
        assert_eq!(evaluate(&format!("xor({pair})"), &s)?, [false, false, true]);
        assert_eq!(evaluate(&format!("and({pair})"), &s)?, [true, false]);
    }
    assert_eq!(
        evaluate(r#"not(subtitle("^(cat|dog)s?$"))"#, &s)?,
        [false, false, true]
    );
    Ok(())
}

#[test]
fn motion_respects_crop_scale_and_blur() -> Result<(), &'static str> {
    let s = Signals {
        video: Some(Video {
            width: 3,
            height: 2,
            frames: &[&[0, 255, 0, 0, 255, 0], &[255, 0, 0, 255, 0, 0]],
        }),
        ..Default::default()
    };
    for (args, hit) in [
        ("2,0,[0,0,2,2]", true),
        ("1,0,[0,0,2,2]", false),
        ("2,1,[0,0,2,2]", false),
        ("1,0,[2,0,1,2]", false),
    ] {
        assert_eq!(evaluate(&format!("motion(0.5,{args})"), &s)?, [false, hit]);
    }
    assert_eq!(evaluate("blackdetect(0.66,0)", &s)?, [true, true]);
    assert!(evaluate("motion(0.1,2,0,[2,0,2,1])", &s).is_err());
    Ok(())
}

#[test]
fn registry_and_invalid_expressions() {
    assert!(reference().contains("motion(threshold=0.02, width=400, blur=1, roi=null) [video]"));
    assert_eq!(reference().lines().count(), 9);
    for bad in [
        "other()",
        "word()",
        "word(1)",
        r#"subtitle("[")"#,
        r#"word("x",2)"#,
        r#"and(word("x"))"#,
        r#"word("x") garbage"#,
        "audio(2)",
        "not()",
    ] {
        assert!(evaluate(bad, &Signals::default()).is_err(), "{bad}");
    }
}
