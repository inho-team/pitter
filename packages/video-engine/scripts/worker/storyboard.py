"""Create a local shot list using the isolated Ollama instance. No external requests."""
import argparse
import json
import time
import urllib.request
from pathlib import Path

FIELDS = ("speaker", "dialogue", "visual", "camera")
SHOT = {
    "type": "object",
    "properties": {k: {"type": "string", "minLength": 1} for k in FIELDS},
    "required": list(FIELDS),
    "additionalProperties": False,
}


def storyboard(brief, count):
    schema = {
        "type": "object",
        "properties": {"shots": {"type": "array", "items": SHOT, "minItems": count, "maxItems": count}},
        "required": ["shots"],
        "additionalProperties": False,
    }
    prompt = f"한국어 단편 드라마의 두 인물이 나누는 대화를 작성하세요. 총 {count}장면입니다. 모든 항목은 한국어로 작성하세요. visual은 한 가지 행동만 묘사하고 camera는 와이드 샷, 미디엄 샷, 클로즈업 중 하나와 움직임을 적으세요. speaker에는 화자 이름만, dialogue에는 상대방에게 직접 말하는 한국어 구어체 대사만 적으세요. 예를 들어 speaker가 누나라면 dialogue는 이거 네 거야? 처럼 자연스럽게 말하세요. 화자 이름을 대사에 쓰지 마세요. 효과음이나 지문을 쓰지 마세요. 앞 대사에 응답하며 사건이 발견, 반응, 해결 순서로 이어져야 합니다. 같은 대사를 반복하지 마세요. 인물과 장소를 유지하세요. 소재는 다음과 같습니다.\n{brief}"
    if count == 3:
        prompt += "\n첫 대사는 한 사람의 질문, 두 번째는 상대의 답변, 세 번째는 다음 행동을 제안하는 말입니다. 마침표와 물음표를 적절히 사용하세요."
    request = {
        "model": "qwen3:8b", "stream": False, "think": False, "keep_alive": 0,
        "options": {"num_ctx": 4096, "num_predict": 1800, "temperature": 0.65, "repeat_penalty": 1.12, "seed": 80},
        "format": schema, "prompt": prompt,
    }
    start = time.monotonic()
    api = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request("http://127.0.0.1:11439/api/generate",
                                 data=json.dumps(request).encode(), headers={"Content-Type": "application/json"})
    with api.open(req, timeout=300) as response:
        result = json.load(response)
    shots = json.loads(result["response"])["shots"]
    if len(shots) != count or any(not isinstance(s.get(k), str) or not any("가" <= c <= "힣" for c in s[k])
                                  for s in shots for k in FIELDS):
        raise ValueError("Expected Korean text for each field in every shot.")
    for shot in shots:
        shot["narration"] = shot.pop("dialogue").strip()
        if ":" in shot["narration"] or len(shot["speaker"]) > 20:
            raise ValueError("Speaker and dialogue must be separate.")
    if len({s["narration"].strip() for s in shots}) != count:
        raise ValueError("Repeated dialogue. Change the brief and retry.")
    return {"model": result["model"], "seconds": round(time.monotonic() - start, 2),
            "tokens": result["eval_count"], "shots": shots}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("brief")
    parser.add_argument("output", type=Path)
    parser.add_argument("--count", type=int, choices=range(1, 9), default=3)
    args = parser.parse_args()
    data = storyboard(args.brief, args.count)
    with args.output.open("x", encoding="utf-8") as out:
        json.dump(data, out, ensure_ascii=False, indent=2)
    print(data["seconds"], "seconds", data["tokens"], "tokens")
