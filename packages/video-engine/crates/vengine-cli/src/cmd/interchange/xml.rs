use super::{
    layout::{Edit, Rate},
    media::Media,
};

pub(super) fn fcpxml(rate: Rate, edits: &[Edit], sources: &[Media]) -> String {
    let mut resources = format!(
        r#"<format id="r0" frameDuration="{}" width="{}" height="{}"/>"#,
        rate.time(1),
        sources[0].width,
        sources[0].height
    );
    let mut spine = String::new();
    for (i, (e, m)) in edits.iter().zip(sources).enumerate() {
        let id = i + 1;
        let audio = if m.channels == 0 {
            String::new()
        } else {
            format!(
                r#" hasAudio="1" audioSources="1" audioChannels="{}""#,
                m.channels
            )
        };
        resources.push_str(&format!(r#"<asset id="r{id}" name="Clip {id}" start="{}" duration="{}" hasVideo="1" format="r0"{audio}><media-rep kind="original-media" src="{}"/></asset>"#,rate.time(m.tc),rate.time(m.frames),m.url));
        spine.push_str(&format!(
            r#"<asset-clip ref="r{id}" name="Clip {id}" offset="{}" start="{}" duration="{}"/>"#,
            rate.time(e.start),
            rate.time(m.tc + e.source),
            rate.time(e.end - e.start)
        ));
    }
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.10"><resources>{resources}</resources><library><event name="Edits"><project name="Edit"><sequence format="r0" duration="{}" tcStart="0s" tcFormat="NDF"><spine>{spine}</spine></sequence></project></event></library></fcpxml>"#,
        rate.time(edits[edits.len() - 1].end)
    )
}

pub(super) fn xmeml(rate: Rate, edits: &[Edit], sources: &[Media]) -> String {
    let ntsc = if rate.den == 1001 { "TRUE" } else { "FALSE" };
    let fps = format!(
        "<rate><timebase>{}</timebase><ntsc>{ntsc}</ntsc></rate>",
        rate.nominal()
    );
    let sample = format!(
        "<samplecharacteristics>{fps}<width>{}</width><height>{}</height><pixelaspectratio>square</pixelaspectratio></samplecharacteristics>",
        sources[0].width, sources[0].height
    );
    let mut video = String::new();
    let mut audio = [String::new(), String::new()];
    for (i, (e, m)) in edits.iter().zip(sources).enumerate() {
        let id = i + 1;
        let display = if m.drop_frame { "DF" } else { "NDF" };
        let channels = if m.channels == 0 {
            String::new()
        } else {
            format!("<audio><channelcount>{}</channelcount></audio>", m.channels)
        };
        let file = format!(
            r#"<file id="f{id}"><name>Clip {id}</name><pathurl>{}</pathurl>{fps}<duration>{}</duration><timecode>{fps}<frame>{}</frame><displayformat>{display}</displayformat></timecode><media><video>{sample}</video>{channels}</media></file>"#,
            m.url, m.frames, m.tc
        );
        let fields = format!(
            "<name>Clip {id}</name><duration>{}</duration>{fps}<start>{}</start><end>{}</end><in>{}</in><out>{}</out>",
            m.frames,
            e.start,
            e.end,
            e.source,
            e.source + e.end - e.start
        );
        let links = (0..=m.channels)
            .map(|n| format!("<link><linkclipref>c{id}-{n}</linkclipref></link>"))
            .collect::<String>();
        video.push_str(&format!(
            r#"<clipitem id="c{id}-0">{fields}{file}{links}</clipitem>"#
        ));
        for (index, track) in audio.iter_mut().take(m.channels as usize).enumerate() {
            let n = index + 1;
            track.push_str(&format!(r#"<clipitem id="c{id}-{n}">{fields}<file id="f{id}"/><sourcetrack><mediatype>audio</mediatype><trackindex>{n}</trackindex></sourcetrack>{links}</clipitem>"#));
        }
    }
    let tracks = audio
        .iter()
        .filter(|t| !t.is_empty())
        .map(|t| format!("<track>{t}</track>"))
        .collect::<String>();
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4"><sequence><name>Edit</name><duration>{}</duration>{fps}<media><video><format>{sample}</format><track>{video}</track></video><audio>{tracks}</audio></media></sequence></xmeml>"#,
        edits[edits.len() - 1].end
    )
}
