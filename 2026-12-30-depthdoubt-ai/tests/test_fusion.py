from depthdoubt.fcw import fcw_state, naive_fcw_state
from depthdoubt.fuse import doubt_from_pair, fuse_cues
from depthdoubt.types import CueEstimate, Detection, VehicleEstimate


def cue(name: str, z: float, sigma: float = 1.0, valid: bool = True) -> CueEstimate:
    return CueEstimate(name=name, distance_m=z, sigma_m=sigma, valid=valid)


def test_agreeing_cues_low_doubt():
    fused, lo, hi, doubt, low = fuse_cues([cue("ground", 20.0, 1.2), cue("size", 20.4, 1.8)])
    assert abs(fused - 20.15) < 0.4
    assert doubt < 0.25
    assert low is False
    assert lo < fused < hi


def test_disagreeing_cues_raise_doubt_and_widen_band():
    fused_ok, lo_ok, hi_ok, doubt_ok, _ = fuse_cues([cue("ground", 18.0), cue("size", 18.5)])
    fused_bad, lo_bad, hi_bad, doubt_bad, low_bad = fuse_cues([cue("ground", 12.0), cue("size", 28.0)])
    assert doubt_bad > doubt_ok
    assert (hi_bad - lo_bad) > (hi_ok - lo_ok)
    assert low_bad is True
    assert lo_bad < fused_bad < hi_bad


def test_single_cue_is_low_confidence():
    fused, lo, hi, doubt, low = fuse_cues([cue("ground", 15.0), cue("size", 0.0, valid=False)])
    assert abs(fused - 15.0) < 1e-6
    assert low is True
    assert doubt >= 0.7
    assert hi > lo


def test_doubt_pair_symmetric():
    assert abs(doubt_from_pair(10, 14) - doubt_from_pair(14, 10)) < 1e-9


def _lead(dist: float, doubt: float, low: bool) -> VehicleEstimate:
    det = Detection(10, 10, 40, 50, 0.9, "car")
    return VehicleEstimate(
        detection=det,
        naive_m=dist,
        fused_m=dist,
        band_low_m=dist - 2,
        band_high_m=dist + 2,
        doubt=doubt,
        cues=[],
        bev_x_m=0.0,
        bev_z_m=dist,
        in_ego_lane=True,
        low_confidence=low,
    )


def test_fcw_warns_when_close_and_confident():
    state, _ = fcw_state(_lead(6.0, 0.1, False), use_doubt=True)
    assert state == "WARN"


def test_fcw_refuses_confident_warn_when_cues_disagree():
    state, _ = fcw_state(_lead(6.0, 0.7, True), use_doubt=True)
    assert state == "LOW_CONFIDENCE"
    naive, _ = naive_fcw_state(6.0)
    assert naive == "WARN"


def test_fcw_clear_when_no_lead():
    state, ttc = fcw_state(None)
    assert state == "CLEAR" and ttc is None
