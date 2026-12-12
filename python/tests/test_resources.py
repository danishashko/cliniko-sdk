import re
from datetime import datetime, timezone

import pytest
from helpers import BASE, cliniko, link, list_env, path, query

from cliniko_sdk import (
    CancellationReason,
    ClinikoError,
    is_group_appointment,
    is_individual_appointment,
    is_unavailable_block,
    today_in,
    windows,
)
from cliniko_sdk.reports import day_bounds


def utc(*parts: int) -> datetime:
    return datetime(*parts, tzinfo=timezone.utc)


def test_get_reaches_archived_and_cancelled():
    """get can reach archived and cancelled records"""
    c, calls, _ = cliniko([{"body": {"id": "5"}}, {"body": {"id": "6"}}])
    c.patients.get("5", include_archived=True)
    c.individual_appointments.get("6", include_cancelled=True)
    assert query(calls[0].url) == "q[]=archived_at:*"
    assert query(calls[1].url) == "q[]=cancelled_at:*"


def test_archive_and_delete_differ():
    """archive and a real delete are different calls, and only some records can be deleted"""
    c, calls, _ = cliniko([{"status": 204}, {"status": 204}, {"body": {"id": "5"}}])
    c.patients.archive("5")
    c.medical_alerts.destroy("8")
    c.patients.unarchive("5")
    assert [f"{x.method} {path(x.url)}" for x in calls] == [
        "POST /v1/patients/5/archive",
        "DELETE /v1/medical_alerts/8",
        "POST /v1/patients/5/unarchive",
    ]
    assert not hasattr(c.patients, "destroy")
    assert not hasattr(c.invoices, "create")


def test_updates_are_partial_patches():
    """updates are partial PATCHes"""
    c, calls, _ = cliniko([{"body": {"id": "6"}}])
    c.individual_appointments.update("6", {"ends_at": None})
    assert calls[0].method == "PATCH"
    assert calls[0].body == {"ends_at": None}


def test_cancel_sends_reason_then_rereads():
    """cancel sends the reason code, then reads the cancelled appointment back"""
    c, calls, _ = cliniko([{"status": 204}, {"body": {"id": "6", "cancelled_at": "2026-12-12T08:00:00Z"}}])
    a = c.individual_appointments.cancel("6", reason=CancellationReason.Sick, note="Flu")
    assert a["cancelled_at"] == "2026-12-12T08:00:00Z"
    assert f"{calls[0].method} {path(calls[0].url)}" == "PATCH /v1/individual_appointments/6/cancel"
    assert calls[0].body == {"cancellation_reason": 30, "cancellation_note": "Flu", "apply_to_repeats": False}
    assert query(calls[1].url) == "q[]=cancelled_at:*"


def test_nested_lists_use_id_filter():
    """nested lists use the top-level list with an id filter"""
    c, calls, _ = cliniko(
        [{"body": list_env("invoice_items", [{"id": "1"}])}, {"body": list_env("medical_alerts", [])}]
    )
    c.invoices.items("9")
    c.medical_alerts.for_patient("3")
    assert f"{path(calls[0].url)}?{query(calls[0].url)}" == "/v1/invoice_items?q[]=invoice_id:=9&per_page=100"
    assert f"{path(calls[1].url)}?{query(calls[1].url)}" == "/v1/medical_alerts?q[]=patient_id:=3&per_page=100"


def test_memo_is_a_communication():
    """a memo is recorded as a communication and sends nothing"""
    c, calls, _ = cliniko([{"body": {"id": "1"}}])
    c.communications.create_memo({"patient_id": "3", "content": "Called about Tuesday", "type_code": 3})
    assert calls[0].body == {"category_code": 12, "type_code": 3, "patient_id": "3", "content": "Called about Tuesday"}


def test_search_one_name_merges():
    """searching one name looks at last and first names and merges the results"""
    c, calls, _ = cliniko(
        [
            {"body": list_env("patients", [{"id": "1", "last_name": "Lee"}])},
            {"body": list_env("patients", [{"id": "1"}, {"id": "2", "first_name": "Leena"}])},
        ]
    )
    found = c.patients.search(name="lee")
    assert [p["id"] for p in found] == ["1", "2"]
    assert re.search(r"q\[\]=last_name:~lee", query(calls[0].url))
    assert re.search(r"q\[\]=first_name:~lee", query(calls[1].url))


def test_date_ranges_cut_into_windows():
    """date ranges are cut into 7-day windows that never start in the past"""
    assert windows("2026-12-01", "2026-12-20", "2026-12-05") == [
        {"from": "2026-12-05", "to": "2026-12-11"},
        {"from": "2026-12-12", "to": "2026-12-18"},
        {"from": "2026-12-19", "to": "2026-12-20"},
    ]
    assert windows("2026-12-01", "2026-12-03", "2026-12-05") == []
    with pytest.raises(ValueError, match="before"):
        windows("2026-12-09", "2026-12-01", "2026-12-01")
    with pytest.raises(ValueError, match="dates like"):
        windows("12/9/2026", "2026-12-10", "2026-12-01")


def test_today_in_clinic_zone():
    """today is worked out in the clinic's time zone"""
    now = utc(2026, 12, 12, 20, 0)
    assert today_in("Australia/Melbourne", now) == "2026-12-13"
    assert today_in(None, now) == "2026-12-12"
    assert day_bounds("2026-12-14", "Australia/Melbourne") == (utc(2026, 12, 13, 13, 0), utc(2026, 12, 14, 13, 0))
    assert day_bounds("2026-12-14") == (utc(2026, 12, 14, 0, 0), utc(2026, 12, 15, 0, 0))


def test_available_times_use_zone_once():
    """available times use the business time zone once, then one call per window"""
    far = "2099-01-01"
    c, calls, _ = cliniko(
        [
            {"body": {"id": "1", "time_zone_identifier": "Europe/London"}},
            {"body": list_env("available_times", [{"appointment_start": "2099-01-02T09:00:00Z"}])},
            {"body": list_env("available_times", [{"appointment_start": "2099-01-09T10:00:00Z"}])},
            {"body": list_env("available_times", [])},
        ]
    )
    times = c.availability.times("1", "2", "3", from_date=far, to_date="2099-01-10")
    assert times == ["2099-01-02T09:00:00Z", "2099-01-09T10:00:00Z"]
    assert path(calls[1].url) == "/v1/businesses/1/practitioners/2/appointment_types/3/available_times"
    assert re.search(r"from=2099-01-01&to=2099-01-07", query(calls[1].url))
    assert re.search(r"from=2099-01-08&to=2099-01-10", query(calls[2].url))
    c.availability.times("1", "2", "3", from_date=far, to_date=far)
    assert len(calls) == 4, "time zone is cached"


def test_available_404_says_online_bookings():
    """a 404 from available times says online bookings are probably off"""
    not_found = {"status": 404, "body": {"message": "The requested resource could not be found"}}
    c, _, _ = cliniko([{"body": {"id": "1", "time_zone_identifier": "UTC"}}, not_found, not_found])
    opts = {"from_date": "2099-01-01", "to_date": "2099-01-03"}
    with pytest.raises(ClinikoError, match="online bookings") as first:
        c.availability.times("1", "2", "3", **opts)
    assert first.value.status == 404
    with pytest.raises(ClinikoError, match="online bookings") as second:
        c.availability.next("1", "2", "3", **opts)
    assert second.value.status == 404


def test_first_available_across_practitioners():
    """first available looks across the practitioners who offer the type"""
    c, _, _ = cliniko(
        [
            {
                "body": list_env(
                    "practitioners",
                    [
                        {"id": "10", "display_name": "Dr A"},
                        {"id": "11", "display_name": "Dr B"},
                        {"id": "12", "display_name": "Dr C"},
                    ],
                )
            },
            {"body": list_env("practitioners", [{"id": "10"}, {"id": "11"}])},
            {"body": {"id": "1", "time_zone_identifier": "UTC"}},
            {"body": {"appointment_start": "2099-01-05T09:00:00Z"}},
            {"body": {"appointment_start": "2099-01-03T15:00:00Z"}},
        ]
    )
    best = c.reports.first_available("1", "3", from_date="2099-01-01", to_date="2099-01-07")
    assert best == {"practitioner_id": "11", "practitioner": "Dr B", "appointment_start": "2099-01-03T15:00:00Z"}


def test_unpaid_invoices_add_cents():
    """unpaid invoices add decimal strings in cents"""
    c, calls, _ = cliniko(
        [
            {
                "body": list_env(
                    "invoices",
                    [
                        {"id": "1", "number": 7, "total_amount": "10.10", "patient": link("/patients/3")},
                        {"id": "2", "total_amount": "20.20"},
                    ],
                )
            }
        ]
    )
    r = c.reports.unpaid_invoices()
    assert r["total"] == "30.30"
    assert r["items"][0]["patient_id"] == "3"
    assert re.search(r"q\[\]=status:=10", query(calls[0].url))


def test_day_schedule_one_day_in_clinic_time():
    """day schedule asks for one day in clinic time and needs no call per patient"""
    c, calls, _ = cliniko(
        [
            {
                "body": list_env(
                    "individual_appointments",
                    [
                        {
                            "id": "1",
                            "starts_at": "2026-12-14T22:00:00Z",
                            "patient_name": "Ana Lee",
                            "patient": link("/patients/3"),
                            "practitioner": link("/practitioners/10"),
                        }
                    ],
                )
            }
        ]
    )
    rows = c.reports.day_schedule("2026-12-15", time_zone="Australia/Sydney", practitioner_id="10")
    assert rows[0] == {
        "id": "1",
        "starts_at": "2026-12-14T22:00:00Z",
        "ends_at": None,
        "patient_name": "Ana Lee",
        "patient_id": "3",
        "practitioner_id": "10",
        "appointment_type_id": None,
        "business_id": None,
        "arrived": None,
        "did_not_arrive": None,
    }
    assert len(calls) == 1
    assert re.search(
        r"starts_at:>=2026-12-14T13:00:00Z&q\[\]=starts_at:<2026-12-15T13:00:00Z&q\[\]=practitioner_id:=10&sort=starts_at",
        query(calls[0].url),
    )


def test_bookings_told_apart():
    """booking records are told apart without a type field"""
    group = {"id": "1", "max_attendees": 6}
    block = {"id": "2", "unavailable_block_type": link("/unavailable_block_types/1")}
    appt = {"id": "3", "patient": link("/patients/1")}
    assert is_group_appointment(group) and not is_individual_appointment(group)
    assert is_unavailable_block(block) and not is_individual_appointment(block)
    assert is_individual_appointment(appt)
    assert BASE.startswith("https://api.uk2.")
