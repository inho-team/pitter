use super::{
    Project,
    layout::{Edit, Rate, Tracks},
    media::Media,
};
use serde_json::{Value, json};

fn time(rate: Rate, frames: f64) -> Value {
    json!({"OTIO_SCHEMA":"RationalTime.1","value":frames,"rate":rate.num as f64/rate.den as f64})
}

fn range(rate: Rate, start: u64, frames: f64) -> Value {
    json!({"OTIO_SCHEMA":"TimeRange.1","start_time":time(rate,start as f64),"duration":time(rate,frames)})
}

fn effect(name: &str) -> Value {
    json!({"OTIO_SCHEMA":"Effect.1","name":name,"effect_name":name,
        "metadata":{"IsIntrinsic":false,"MatchName":name}})
}

fn track(
    project: &Project,
    edits: &[Edit],
    sources: &[Media],
    video: bool,
) -> Result<Value, String> {
    let rate = project.fps;
    let kind = if video { "Video" } else { "Audio" };
    let mut children = Vec::new();
    for ((c, e), m) in project.clips.iter().zip(edits).zip(sources) {
        let channels = Tracks::select(c, m.channels)?;
        if (video && !channels.video) || (!video && channels.audio == 0) {
            children.push(
                json!({"OTIO_SCHEMA":"Gap.1","source_range":range(rate,0,(e.end-e.start) as f64)}),
            );
            continue;
        }
        let mut effects: Vec<_> = c.effects.iter().map(|s| effect(s)).collect();
        if c.speed != 1. {
            effects.push(json!({"OTIO_SCHEMA":"LinearTimeWarp.1","effect_name":"LinearTimeWarp","name":"Speed","time_scalar":c.speed,"metadata":{}}));
        }
        let reference = json!({"OTIO_SCHEMA":"ExternalReference.1","target_url":m.url,
            "available_range":range(rate,m.tc,m.frames as f64),"metadata":{}});
        children.push(json!({
            "OTIO_SCHEMA":"Clip.2","name":c.name.as_ref().unwrap_or(&c.file),
            "media_references":{"DEFAULT_MEDIA":reference},"active_media_reference_key":"DEFAULT_MEDIA",
            "source_range":range(rate,m.tc+e.source,c.source_frames(e)),
            "effects":effects,"markers":[],"enabled":true,
            "metadata":{"channels":channels.code(),"transition":c.transition}
        }));
    }
    Ok(
        json!({"OTIO_SCHEMA":"Track.1","kind":kind,"name":kind,"children":children,
        "source_range":null,"metadata":{},"effects":[],"markers":[]}),
    )
}

pub(super) fn export(
    project: &Project,
    edits: &[Edit],
    sources: &[Media],
) -> Result<String, String> {
    let rate = project.fps;
    let mut markers = Vec::new();
    for marker in &project.markers {
        let start = rate.frames(marker.at_us)?;
        if start >= edits.last().ok_or("Missing edits")?.end || marker.comment.trim().is_empty() {
            return Err("Give each marker a comment and a position inside the timeline".into());
        }
        markers.push(json!({"OTIO_SCHEMA":"Marker.2","name":marker.comment,
            "marked_range":range(rate,start,0.),"color":"RED",
            "metadata":{"comment":marker.comment,"Resolve_OTIO":{"Note":marker.comment}}}));
    }
    let effects: Vec<_> = project.effects.iter().map(|s| effect(s)).collect();
    let tracks = [
        track(project, edits, sources, true)?,
        track(project, edits, sources, false)?,
    ];
    let timeline = json!({"OTIO_SCHEMA":"Timeline.1","name":"Edit","metadata":{},
        "global_start_time":time(rate,0.),"tracks":{"OTIO_SCHEMA":"Stack.1","name":"tracks",
            "children":tracks,"effects":effects,"markers":markers,"source_range":null,"metadata":{}}});
    serde_json::to_string_pretty(&timeline).map_err(|e| e.to_string())
}
