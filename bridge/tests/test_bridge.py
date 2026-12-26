"""Integration tests for SuperAI StemMix Bridge using FastAPI TestClient."""

from __future__ import annotations

import io
import math
import sys
import wave
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

BRIDGE_DIR = Path(__file__).resolve().parents[1]
if str(BRIDGE_DIR) not in sys.path:
    sys.path.insert(0, str(BRIDGE_DIR))

from server import app  # noqa: E402

client = TestClient(app)


def _synthesize_test_stereo_wav(sample_rate: int = 22050, duration_sec: float = 2.0) -> bytes:
    """Synthesize a stereo WAV with distinct bass, vocal, drum transient, and wide side chords."""
    n = int(sample_rate * duration_sec)
    t = np.arange(n, dtype=np.float64) / float(sample_rate)

    # 1. Low-frequency bass (< 220 Hz)
    bass = 0.28 * np.sin(2.0 * math.pi * 98.0 * t)

    # 2. Centered vocal melody (660 Hz + 1320 Hz harmonic, identical on L and R)
    vocal_env = 0.5 + 0.5 * np.sin(2.0 * math.pi * 1.5 * t)
    vocals = 0.25 * vocal_env * (
        0.7 * np.sin(2.0 * math.pi * 660.0 * t)
        + 0.3 * np.sin(2.0 * math.pi * 1320.0 * t)
    )

    # 3. Percussive drum bursts every 0.5s
    drums = np.zeros(n, dtype=np.float64)
    rng = np.random.default_rng(42)
    for beat_t in (0.0, 0.5, 1.0, 1.5):
        start = int(beat_t * sample_rate)
        length = min(int(0.08 * sample_rate), n - start)
        if length > 0:
            bt = np.arange(length, dtype=np.float64) / float(sample_rate)
            burst = np.exp(-bt * 45.0) * (
                0.5 * np.sin(2.0 * math.pi * 110.0 * bt)
                + 0.5 * rng.uniform(-1.0, 1.0, size=length)
            )
            drums[start : start + length] += 0.35 * burst

    # 4. Wide stereo side accompaniment (anti-phase L/R shimmer)
    chord_side = 0.20 * np.sin(2.0 * math.pi * 523.25 * t)
    left = bass + vocals + drums + chord_side
    right = bass + vocals + drums - chord_side

    peak = float(max(np.max(np.abs(left)), np.max(np.abs(right))))
    if peak > 0.9:
        left = left * (0.85 / peak)
        right = right * (0.85 / peak)

    interleaved = np.empty(n * 2, dtype=np.float64)
    interleaved[0::2] = left
    interleaved[1::2] = right
    pcm16 = np.round(interleaved * 32767.0).astype("<i2")

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm16.tobytes())
    return buf.getvalue()


def test_health_endpoint() -> None:
    resp = client.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["service"] == "superai-stemmix-bridge"
    assert data["engine"] == "numpy-spectral-ms"


def test_presets_crud_and_not_found() -> None:
    create_resp = client.post(
        "/api/presets",
        json={
            "name": "卡拉OK人声消除",
            "channels": {
                "vocals": {"volume": 0.0, "muted": True, "solo": False, "pan": 0.0},
                "drums": {"volume": 1.0, "muted": False, "solo": False, "pan": 0.0},
                "bass": {"volume": 1.1, "muted": False, "solo": False, "pan": 0.0},
                "other": {"volume": 1.0, "muted": False, "solo": False, "pan": 0.0},
            },
        },
    )
    assert create_resp.status_code == 201
    created = create_resp.json()
    preset_id = created["id"]
    assert created["name"] == "卡拉OK人声消除"

    list_resp = client.get("/api/presets")
    assert list_resp.status_code == 200
    ids = [item["id"] for item in list_resp.json()["presets"]]
    assert preset_id in ids

    del_resp = client.delete(f"/api/presets/{preset_id}")
    assert del_resp.status_code == 200
    assert del_resp.json()["status"] == "deleted"

    missing_resp = client.delete(f"/api/presets/{preset_id}")
    assert missing_resp.status_code == 404


def test_stems_separate_4stem_energy_conservation_and_mixdown() -> None:
    wav_bytes = _synthesize_test_stereo_wav(sample_rate=22050, duration_sec=2.0)

    resp = client.post(
        "/api/stems/separate",
        json={
            "filename": "synthetic_studio_test.wav",
            "audio_hex": wav_bytes.hex(),
            "mode": "4-stem",
            "bass_cutoff_hz": 220.0,
            "vocal_strength": 0.85,
            "drum_sensitivity": 0.65,
            "stem_gains": {"vocals": 0.0, "drums": 1.0, "bass": 1.0, "other": 1.0},
            "include_mixdown": True,
        },
    )
    assert resp.status_code == 200
    body = resp.json()

    assert body["sample_rate"] == 22050
    assert body["channels"] == 2
    assert abs(body["duration_sec"] - 2.0) < 0.02

    # Verify exact waveform & energy conservation
    assert body["reconstruction_rmse"] < 1e-6
    assert abs(body["energy_conservation"] - 1.0) < 1e-4
    assert abs(body["reconstructed_energy"] - body["original_energy"]) < 1e-3

    # All 4 stems must capture real positive energy from the multi-part signal
    stems = body["stems"]
    for name in ("vocals", "drums", "bass", "other"):
        assert stems[name]["energy"] > 0.0
        assert stems[name]["energy_ratio"] > 1.0

    total_ratio = sum(stems[name]["energy_ratio"] for name in ("vocals", "drums", "bass", "other"))
    assert 99.5 <= total_ratio <= 100.5

    # Verify returned mixdown WAV is valid stereo PCM WAV
    assert body["mixdown_wav_hex"] is not None
    mix_bytes = bytes.fromhex(body["mixdown_wav_hex"])
    with wave.open(io.BytesIO(mix_bytes), "rb") as wf:
        assert wf.getnchannels() == 2
        assert wf.getframerate() == 22050
        assert wf.getnframes() == body["frame_count"]


def test_stems_separate_2stem_raw_wav_and_invalid_input() -> None:
    wav_bytes = _synthesize_test_stereo_wav(sample_rate=16000, duration_sec=1.0)

    # Also test direct raw audio/wav binary upload
    resp = client.post(
        "/api/stems/separate?filename=two_stem.wav&mode=2-stem",
        content=wav_bytes,
        headers={"Content-Type": "audio/wav"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["reconstruction_rmse"] < 1e-6
    assert body["stems"]["drums"]["energy"] == 0.0
    assert body["stems"]["bass"]["energy"] == 0.0
    assert body["stems"]["vocals"]["energy"] > 0.0
    assert body["stems"]["other"]["energy"] > 0.0

    bad_resp = client.post(
        "/api/stems/separate",
        json={
            "filename": "corrupt.wav",
            "audio_hex": b"not-a-valid-wav-file".hex(),
        },
    )
    assert bad_resp.status_code == 400


def test_jobs_and_batch_endpoints() -> None:
    job_resp = client.post(
        "/api/jobs",
        json={"track_name": "demo_song.wav", "mode": "4-stem", "output_format": "wav"},
    )
    assert job_resp.status_code == 201
    job = job_resp.json()
    job_id = job["id"]
    assert job["status"] == "queued"

    get_resp = client.get(f"/api/jobs/{job_id}")
    assert get_resp.status_code == 200
    assert get_resp.json()["id"] == job_id

    cancel_resp = client.post(f"/api/jobs/{job_id}/cancel")
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["status"] == "cancelled"

    batch_resp = client.post(
        "/api/batch",
        json={
            "items": [
                {"track_name": "track_01.wav", "mode": "4-stem"},
                {"track_name": "track_02.wav", "mode": "2-stem"},
            ]
        },
    )
    assert batch_resp.status_code == 201
    batch = batch_resp.json()
    assert batch["count"] == 2
    assert len(batch["jobs"]) == 2
