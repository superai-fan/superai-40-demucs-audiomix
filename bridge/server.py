"""SuperAI StemMix Studio — Lightweight Python Audio Separation Bridge.

Provides real numpy spectral + Mid/Side 4-stem separation, energy conservation
analysis, preset CRUD, job queue management, and batch enqueue endpoints.
"""

from __future__ import annotations

import io
import math
import uuid
import wave
from datetime import datetime, timezone
from typing import Dict, List, Literal, Optional, Tuple

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

app = FastAPI(
    title="SuperAI StemMix Bridge",
    version="1.0.0",
    description="Local audio stem separation and studio mixer bridge service.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------------------
# Data Models
# ---------------------------------------------------------------------------


class StemChannelConfig(BaseModel):
    volume: float = Field(default=1.0, ge=0.0, le=1.5)
    muted: bool = False
    solo: bool = False
    pan: float = Field(default=0.0, ge=-1.0, le=1.0)


class ChannelMapModel(BaseModel):
    vocals: StemChannelConfig = Field(default_factory=StemChannelConfig)
    drums: StemChannelConfig = Field(default_factory=StemChannelConfig)
    bass: StemChannelConfig = Field(default_factory=StemChannelConfig)
    other: StemChannelConfig = Field(default_factory=StemChannelConfig)


class PresetCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    channels: ChannelMapModel = Field(default_factory=ChannelMapModel)


class PresetItem(BaseModel):
    id: str
    name: str
    channels: ChannelMapModel
    created_at: str


class StemGainsModel(BaseModel):
    vocals: float = Field(default=1.0, ge=0.0, le=1.5)
    drums: float = Field(default=1.0, ge=0.0, le=1.5)
    bass: float = Field(default=1.0, ge=0.0, le=1.5)
    other: float = Field(default=1.0, ge=0.0, le=1.5)


class SeparateStemsRequest(BaseModel):
    filename: str = Field(default="track.wav", min_length=1, max_length=200)
    audio_hex: str = Field(..., min_length=16)
    mode: Literal["4-stem", "2-stem"] = "4-stem"
    bass_cutoff_hz: float = Field(default=220.0, ge=80.0, le=450.0)
    vocal_strength: float = Field(default=0.85, ge=0.3, le=1.0)
    drum_sensitivity: float = Field(default=0.65, ge=0.2, le=1.0)
    stem_gains: StemGainsModel = Field(default_factory=StemGainsModel)
    include_mixdown: bool = False


class StemEnergyStats(BaseModel):
    rms_db: float
    peak_db: float
    energy: float
    energy_ratio: float


class SeparateStemsResponse(BaseModel):
    filename: str
    mode: str
    sample_rate: int
    channels: int
    frame_count: int
    duration_sec: float
    stems: Dict[str, StemEnergyStats]
    original_energy: float
    reconstructed_energy: float
    reconstruction_rmse: float
    energy_conservation: float
    recommended_mix: Dict[str, float]
    mixdown_wav_hex: Optional[str] = None


class JobCreateRequest(BaseModel):
    track_name: str = Field(..., min_length=1, max_length=200)
    mode: Literal["4-stem", "2-stem"] = "4-stem"
    output_format: Literal["wav", "flac", "mp3"] = "wav"
    stem_gains: StemGainsModel = Field(default_factory=StemGainsModel)


class JobRecord(BaseModel):
    id: str
    track_name: str
    mode: str
    output_format: str
    stem_gains: StemGainsModel
    status: Literal["queued", "running", "completed", "cancelled"]
    progress: int
    created_at: str
    updated_at: str


class BatchItemInput(BaseModel):
    track_name: str = Field(..., min_length=1, max_length=200)
    mode: Literal["4-stem", "2-stem"] = "4-stem"
    output_format: Literal["wav", "flac", "mp3"] = "wav"
    stem_gains: StemGainsModel = Field(default_factory=StemGainsModel)


class BatchCreateRequest(BaseModel):
    items: List[BatchItemInput] = Field(..., min_length=1, max_length=50)


# ---------------------------------------------------------------------------
# In-memory state (zero pre-seeded user secrets or fake audio tracks)
# ---------------------------------------------------------------------------

_PRESETS: Dict[str, PresetItem] = {}
_JOBS: Dict[str, JobRecord] = {}


# ---------------------------------------------------------------------------
# Pure NumPy + stdlib wave 4-Stem Separation DSP Engine
# ---------------------------------------------------------------------------


def _decode_wav_bytes(raw_bytes: bytes) -> Tuple[np.ndarray, np.ndarray, int, int]:
    """Decode standard PCM WAV bytes into normalized float64 (left, right) arrays."""
    try:
        with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
            num_channels = wf.getnchannels()
            sample_width = wf.getsampwidth()
            sample_rate = wf.getframerate()
            frame_count = wf.getnframes()
            pcm_bytes = wf.readframes(frame_count)
    except (wave.Error, EOFError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid WAV audio payload: {exc}") from exc

    if frame_count <= 0 or sample_rate <= 0:
        raise HTTPException(status_code=400, detail="WAV file contains zero audio frames.")

    if sample_width == 2:
        samples = np.frombuffer(pcm_bytes, dtype="<i2").astype(np.float64) / 32768.0
    elif sample_width == 1:
        samples = (np.frombuffer(pcm_bytes, dtype=np.uint8).astype(np.float64) - 128.0) / 128.0
    elif sample_width == 4:
        samples = np.frombuffer(pcm_bytes, dtype="<i4").astype(np.float64) / 2147483648.0
    else:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported WAV sample width: {sample_width * 8}-bit PCM.",
        )

    if num_channels == 1:
        left = samples.copy()
        right = samples.copy()
    elif num_channels >= 2:
        reshaped = samples.reshape(-1, num_channels)
        left = reshaped[:, 0].copy()
        right = reshaped[:, 1].copy()
    else:
        raise HTTPException(status_code=400, detail="Invalid WAV channel count.")

    return left, right, sample_rate, num_channels


def _encode_wav_bytes(left: np.ndarray, right: np.ndarray, sample_rate: int) -> bytes:
    """Encode stereo float arrays into 16-bit PCM WAV bytes."""
    n = min(len(left), len(right))
    interleaved = np.empty(n * 2, dtype=np.float64)
    interleaved[0::2] = np.clip(left[:n], -1.0, 1.0)
    interleaved[1::2] = np.clip(right[:n], -1.0, 1.0)
    pcm16 = np.round(interleaved * 32767.0).astype("<i2")

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm16.tobytes())
    return buf.getvalue()


def _moving_average(signal: np.ndarray, window: int) -> np.ndarray:
    """O(N) boxcar moving average using cumulative sums."""
    n = len(signal)
    w = max(1, min(window, n))
    if w <= 1:
        return signal.copy()
    padded = np.pad(signal, (w - 1, 0), mode="edge")
    csum = np.cumsum(np.insert(padded, 0, 0.0))
    return (csum[w:] - csum[:-w]) / float(w)


def _smooth_band_mask(
    freqs: np.ndarray, low_hz: Optional[float], high_hz: Optional[float]
) -> np.ndarray:
    """Smooth raised-cosine spectral mask in [0, 1] to avoid brick-wall ringing."""
    mask = np.ones_like(freqs, dtype=np.float64)
    if low_hz is not None and low_hz > 0:
        f0 = low_hz * 0.85
        f1 = low_hz * 1.15
        ramp = np.clip((freqs - f0) / max(1e-6, f1 - f0), 0.0, 1.0)
        mask *= 0.5 * (1.0 - np.cos(np.pi * ramp))
    if high_hz is not None and high_hz > 0:
        f0 = high_hz * 0.85
        f1 = high_hz * 1.15
        ramp = np.clip((freqs - f0) / max(1e-6, f1 - f0), 0.0, 1.0)
        mask *= 0.5 * (1.0 + np.cos(np.pi * ramp))
    return mask


def separate_stems_numpy(
    left: np.ndarray,
    right: np.ndarray,
    sample_rate: int,
    mode: str = "4-stem",
    bass_cutoff_hz: float = 220.0,
    vocal_strength: float = 0.85,
    drum_sensitivity: float = 0.65,
) -> Dict[str, Tuple[np.ndarray, np.ndarray]]:
    """Complementary spectral + Mid/Side + transient 4-stem separation.

    Guarantees exact sample-level waveform conservation:
    vocals + drums + bass + other == original
    """
    n = len(left)
    freqs = np.fft.rfftfreq(n, d=1.0 / float(sample_rate))

    # 1. Frequency-domain smooth low-pass crossover (< bass_cutoff_hz)
    lp_mask = _smooth_band_mask(freqs, low_hz=None, high_hz=bass_cutoff_hz)
    low_l = np.fft.irfft(np.fft.rfft(left) * lp_mask, n=n)
    low_r = np.fft.irfft(np.fft.rfft(right) * lp_mask, n=n)
    high_l = left - low_l
    high_r = right - low_r

    # 2. Vectorized fast/slow envelope transient detector for Drums (kick + snare/hat)
    fast_win = max(1, int(sample_rate * 0.004))
    slow_win = max(4, int(sample_rate * 0.055))
    smooth_win = max(1, int(sample_rate * 0.010))
    threshold = 1.45 - np.clip(drum_sensitivity, 0.2, 1.0) * 0.40

    low_mid_abs = np.abs(0.5 * (low_l + low_r))
    high_mid_abs = np.abs(0.5 * (high_l + high_r))

    low_ratio = _moving_average(low_mid_abs, fast_win) / (
        _moving_average(low_mid_abs, slow_win) + 1e-5
    )
    high_ratio = _moving_average(high_mid_abs, fast_win) / (
        _moving_average(high_mid_abs, slow_win) + 1e-5
    )

    kick_mask = _moving_average(
        np.clip((low_ratio - threshold) * 1.15, 0.0, 0.88), smooth_win
    )
    snare_mask = _moving_average(
        np.clip((high_ratio - threshold) * 1.25, 0.0, 0.92), smooth_win
    )

    kick_l = low_l * kick_mask
    kick_r = low_r * kick_mask
    bass_l = low_l - kick_l
    bass_r = low_r - kick_r

    hi_drum_l = high_l * snare_mask
    hi_drum_r = high_r * snare_mask
    drums_l = kick_l + hi_drum_l
    drums_r = kick_r + hi_drum_r

    rem_high_l = high_l - hi_drum_l
    rem_high_r = high_r - hi_drum_r

    # 3. Mid/Side decomposition + Vocal Bandpass (250Hz - 3800Hz) + center dominance
    rem_mid = 0.5 * (rem_high_l + rem_high_r)
    rem_side = 0.5 * (rem_high_l - rem_high_r)

    vocal_bp_mask = _smooth_band_mask(freqs, low_hz=250.0, high_hz=3800.0)
    vocal_mid = np.fft.irfft(np.fft.rfft(rem_mid) * vocal_bp_mask, n=n)

    env_win = max(1, int(sample_rate * 0.015))
    mid_env = _moving_average(np.abs(vocal_mid), env_win)
    side_env = _moving_average(np.abs(rem_side), env_win)
    center_ratio = mid_env / (mid_env + side_env * 1.35 + 1e-5)
    vocal_mask = np.clip(center_ratio * float(vocal_strength) * 1.15, 0.0, 1.0)

    vocals_l = vocal_mid * vocal_mask
    vocals_r = vocals_l.copy()

    # 4. Exact residual forms Other (Accompaniment)
    other_l = rem_high_l - vocals_l
    other_r = rem_high_r - vocals_r

    if mode == "2-stem":
        zeros = np.zeros(n, dtype=np.float64)
        return {
            "vocals": (vocals_l, vocals_r),
            "drums": (zeros.copy(), zeros.copy()),
            "bass": (zeros.copy(), zeros.copy()),
            "other": (left - vocals_l, right - vocals_r),
        }

    return {
        "vocals": (vocals_l, vocals_r),
        "drums": (drums_l, drums_r),
        "bass": (bass_l, bass_r),
        "other": (other_l, other_r),
    }


def _compute_energy_metrics(left: np.ndarray, right: np.ndarray) -> Tuple[float, float, float]:
    energy = float(0.5 * (np.sum(left * left) + np.sum(right * right)))
    n = max(1, len(left))
    rms = math.sqrt(energy / n)
    peak = float(max(np.max(np.abs(left)), np.max(np.abs(right)))) if n > 0 else 0.0
    rms_db = round(20.0 * math.log10(rms), 2) if rms > 1e-7 else -96.0
    peak_db = round(20.0 * math.log10(peak), 2) if peak > 1e-7 else -96.0
    return energy, rms_db, peak_db


# ---------------------------------------------------------------------------
# API Routes
# ---------------------------------------------------------------------------


@app.get("/api/health")
def get_health() -> Dict[str, object]:
    active_jobs = sum(1 for j in _JOBS.values() if j.status in ("queued", "running"))
    return {
        "status": "ok",
        "service": "superai-stemmix-bridge",
        "engine": "numpy-spectral-ms",
        "active_jobs": active_jobs,
        "total_presets": len(_PRESETS),
        "timestamp": _now_iso(),
    }


@app.get("/api/presets")
def list_presets() -> Dict[str, List[PresetItem]]:
    return {"presets": list(_PRESETS.values())}


@app.post("/api/presets", status_code=201)
def create_preset(payload: PresetCreateRequest) -> PresetItem:
    preset_id = f"preset_{uuid.uuid4().hex[:10]}"
    item = PresetItem(
        id=preset_id,
        name=payload.name.strip(),
        channels=payload.channels,
        created_at=_now_iso(),
    )
    _PRESETS[preset_id] = item
    return item


@app.delete("/api/presets/{preset_id}")
def delete_preset(preset_id: str) -> Dict[str, str]:
    if preset_id not in _PRESETS:
        raise HTTPException(status_code=404, detail="Preset not found.")
    del _PRESETS[preset_id]
    return {"status": "deleted", "id": preset_id}


@app.post("/api/stems/separate", response_model=SeparateStemsResponse)
async def separate_stems_endpoint(request: Request) -> SeparateStemsResponse:
    content_type = (request.headers.get("content-type") or "").lower()
    if content_type.startswith("audio/") or content_type.startswith("application/octet-stream"):
        raw_bytes = await request.body()
        qp = request.query_params
        filename = qp.get("filename", "track.wav")
        mode = qp.get("mode", "4-stem")
        if mode not in ("4-stem", "2-stem"):
            raise HTTPException(status_code=400, detail="Unsupported separation mode.")
        bass_cutoff_hz = float(qp.get("bass_cutoff_hz", "220.0"))
        vocal_strength = float(qp.get("vocal_strength", "0.85"))
        drum_sensitivity = float(qp.get("drum_sensitivity", "0.65"))
        include_mixdown = qp.get("include_mixdown", "false").lower() == "true"
        gains = StemGainsModel()
    else:
        body_json = await request.json()
        payload = SeparateStemsRequest.model_validate(body_json)
        try:
            raw_bytes = bytes.fromhex(payload.audio_hex)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid hex audio payload: {exc}") from exc
        filename = payload.filename
        mode = payload.mode
        bass_cutoff_hz = payload.bass_cutoff_hz
        vocal_strength = payload.vocal_strength
        drum_sensitivity = payload.drum_sensitivity
        include_mixdown = payload.include_mixdown
        gains = payload.stem_gains

    left, right, sample_rate, num_channels = _decode_wav_bytes(raw_bytes)
    stems = separate_stems_numpy(
        left=left,
        right=right,
        sample_rate=sample_rate,
        mode=mode,
        bass_cutoff_hz=bass_cutoff_hz,
        vocal_strength=vocal_strength,
        drum_sensitivity=drum_sensitivity,
    )

    rec_l = (
        stems["vocals"][0]
        + stems["drums"][0]
        + stems["bass"][0]
        + stems["other"][0]
    )
    rec_r = (
        stems["vocals"][1]
        + stems["drums"][1]
        + stems["bass"][1]
        + stems["other"][1]
    )

    orig_energy, _, _ = _compute_energy_metrics(left, right)
    rec_energy, _, _ = _compute_energy_metrics(rec_l, rec_r)
    diff_energy = float(0.5 * (np.sum((left - rec_l) ** 2) + np.sum((right - rec_r) ** 2)))
    reconstruction_rmse = math.sqrt(diff_energy / max(1, len(left)))
    energy_conservation = (rec_energy / orig_energy) if orig_energy > 1e-12 else 1.0

    raw_stats: Dict[str, Tuple[float, float, float]] = {}
    total_stem_energy = 0.0
    for key in ("vocals", "drums", "bass", "other"):
        e, rdb, pdb = _compute_energy_metrics(stems[key][0], stems[key][1])
        raw_stats[key] = (e, rdb, pdb)
        total_stem_energy += e

    stem_stats: Dict[str, StemEnergyStats] = {}
    for key in ("vocals", "drums", "bass", "other"):
        e, rdb, pdb = raw_stats[key]
        ratio = round((e / total_stem_energy) * 100.0, 2) if total_stem_energy > 1e-12 else 0.0
        stem_stats[key] = StemEnergyStats(
            rms_db=rdb,
            peak_db=pdb,
            energy=round(e, 6),
            energy_ratio=ratio,
        )

    # Balanced studio mix recommendation based on relative stem energy
    recommended_mix: Dict[str, float] = {}
    for key in ("vocals", "drums", "bass", "other"):
        ratio = stem_stats[key].energy_ratio
        if ratio < 12.0 and (mode == "4-stem" or key in ("vocals", "other")):
            recommended_mix[key] = 1.15
        elif ratio > 50.0:
            recommended_mix[key] = 0.9
        else:
            recommended_mix[key] = 1.0

    mixdown_hex: Optional[str] = None
    if include_mixdown:
        mix_l = (
            stems["vocals"][0] * gains.vocals
            + stems["drums"][0] * gains.drums
            + stems["bass"][0] * gains.bass
            + stems["other"][0] * gains.other
        )
        mix_r = (
            stems["vocals"][1] * gains.vocals
            + stems["drums"][1] * gains.drums
            + stems["bass"][1] * gains.bass
            + stems["other"][1] * gains.other
        )
        peak = float(max(np.max(np.abs(mix_l)), np.max(np.abs(mix_r))))
        if peak > 0.98:
            mix_l = mix_l * (0.98 / peak)
            mix_r = mix_r * (0.98 / peak)
        wav_out = _encode_wav_bytes(mix_l, mix_r, sample_rate)
        mixdown_hex = wav_out.hex()

    return SeparateStemsResponse(
        filename=filename,
        mode=mode,
        sample_rate=sample_rate,
        channels=num_channels,
        frame_count=len(left),
        duration_sec=round(len(left) / float(sample_rate), 4),
        stems=stem_stats,
        original_energy=round(orig_energy, 6),
        reconstructed_energy=round(rec_energy, 6),
        reconstruction_rmse=round(reconstruction_rmse, 10),
        energy_conservation=round(energy_conservation, 6),
        recommended_mix=recommended_mix,
        mixdown_wav_hex=mixdown_hex,
    )


@app.get("/api/jobs")
def list_jobs() -> Dict[str, List[JobRecord]]:
    return {"jobs": list(_JOBS.values())}


@app.post("/api/jobs", status_code=201)
def create_job(payload: JobCreateRequest) -> JobRecord:
    job_id = f"job_{uuid.uuid4().hex[:10]}"
    now = _now_iso()
    record = JobRecord(
        id=job_id,
        track_name=payload.track_name.strip(),
        mode=payload.mode,
        output_format=payload.output_format,
        stem_gains=payload.stem_gains,
        status="queued",
        progress=0,
        created_at=now,
        updated_at=now,
    )
    _JOBS[job_id] = record
    return record


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> JobRecord:
    record = _JOBS.get(job_id)
    if not record:
        raise HTTPException(status_code=404, detail="Job not found.")
    return record


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str) -> JobRecord:
    record = _JOBS.get(job_id)
    if not record:
        raise HTTPException(status_code=404, detail="Job not found.")
    updated = record.model_copy(
        update={"status": "cancelled", "updated_at": _now_iso()}
    )
    _JOBS[job_id] = updated
    return updated


@app.post("/api/batch", status_code=201)
def create_batch(payload: BatchCreateRequest) -> Dict[str, object]:
    batch_id = f"batch_{uuid.uuid4().hex[:10]}"
    created: List[JobRecord] = []
    now = _now_iso()
    for item in payload.items:
        job_id = f"job_{uuid.uuid4().hex[:10]}"
        record = JobRecord(
            id=job_id,
            track_name=item.track_name.strip(),
            mode=item.mode,
            output_format=item.output_format,
            stem_gains=item.stem_gains,
            status="queued",
            progress=0,
            created_at=now,
            updated_at=now,
        )
        _JOBS[job_id] = record
        created.append(record)
    return {
        "batch_id": batch_id,
        "count": len(created),
        "jobs": created,
    }
