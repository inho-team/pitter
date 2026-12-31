use serde::Deserialize;

#[derive(Deserialize, Clone, Copy)]
#[serde(deny_unknown_fields)]
pub(super) struct Rate {
    pub num: u64,
    pub den: u64,
}

impl Rate {
    pub fn nominal(self) -> u64 {
        self.num.div_ceil(self.den)
    }
    pub fn time(self, frames: u64) -> String {
        format!("{}/{}s", frames * self.den, self.num)
    }
    pub fn frames(self, us: u64) -> Result<u64, String> {
        if us > 86_400_000_000 {
            return Err("Time exceeds one day".into());
        }
        Ok((us * self.num + 500_000 * self.den) / (1_000_000 * self.den))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Clip {
    pub file: String,
    #[serde(default)]
    pub in_us: u64,
    pub duration_us: u64,
    #[serde(default)]
    pub overlap_us: u64,
    #[serde(default)]
    pub effects: Vec<String>,
}

#[derive(Debug, PartialEq)]
pub(super) struct Edit {
    pub start: u64,
    pub end: u64,
    pub source: u64,
}

pub(super) fn layout(rate: Rate, clips: &[Clip]) -> Result<Vec<Edit>, String> {
    if !matches!(
        (rate.num, rate.den),
        (1..=120, 1) | (24000 | 30000 | 60000, 1001)
    ) || clips.is_empty()
    {
        return Err("Provide clips and a supported frame rate".into());
    }
    let mut edits: Vec<Edit> = Vec::new();
    let mut end_us: u64 = 0;
    let mut previous_tail = 0;
    for clip in clips {
        // Round absolute boundaries once, so sub-frame remainders survive long sequences.
        let begin_us = end_us
            .checked_sub(clip.overlap_us)
            .ok_or("Invalid overlap")?;
        let begin = rate.frames(begin_us)?;
        let overlap = rate.frames(end_us)? - begin;
        end_us = begin_us
            .checked_add(clip.duration_us)
            .ok_or("Invalid clip duration")?;
        let timeline = rate.frames(end_us)?;
        let duration = timeline - begin;
        if overlap >= duration
            || (clip.overlap_us > 0 && (overlap == 0 || overlap >= previous_tail))
        {
            return Err("Invalid clip duration or transition overlap".into());
        }
        let head = overlap.div_ceil(2);
        let start = begin + head;
        if let Some(last) = edits.last_mut() {
            last.end = start;
        }
        edits.push(Edit {
            start,
            end: timeline,
            source: rate.frames(clip.in_us)? + head,
        });
        previous_tail = duration - overlap;
    }
    Ok(edits)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn odd_and_even_overlaps_share_one_edit_without_drift() {
        let rate = Rate {
            num: 30000,
            den: 1001,
        };
        let clip = |overlap_us| Clip {
            file: String::new(),
            in_us: 1001000,
            duration_us: 1001000,
            overlap_us,
            effects: vec![],
        };
        assert_eq!(
            layout(rate, &[clip(0), clip(166833), clip(133467)]).unwrap(),
            [
                Edit {
                    start: 0,
                    end: 28,
                    source: 30
                },
                Edit {
                    start: 28,
                    end: 53,
                    source: 33
                },
                Edit {
                    start: 53,
                    end: 81,
                    source: 32
                }
            ]
        );
        let seconds: Vec<_> = (0..100)
            .map(|_| Clip {
                duration_us: 1_000_000,
                ..clip(0)
            })
            .collect();
        assert_eq!(layout(rate, &seconds).unwrap()[99].end, 2997);
        assert!(layout(rate, &[clip(100100)]).is_err());
        assert!(layout(rate, &[clip(0), clip(900900), clip(200200)]).is_err());
    }
}
