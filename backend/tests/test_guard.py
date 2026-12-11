"""Coach output guards by mode."""

from __future__ import annotations

import pytest

from bluemeld.agents.guard import REMOVED_LINE, check, check_answer, normalize, redact
from bluemeld.agents.redaction import Redactor

pytestmark = pytest.mark.unit

CATALOG = [
    ("T1059.001", "PowerShell"),
    ("T1566.001", "Spearphishing Attachment"),
    ("T1021.002", "SMB/Windows Admin Shares"),
    ("T1110", "Brute Force"),
]

QUERIES = [
    "Try index=main sourcetype=sysmon EventCode=1",
    "search that data | stats count by dest_ip",
    "DeviceProcessEvents | where FileName == 'powershell.exe'",
    "detection:\n  selection:\n    Image|endswith: '\\\\powershell.exe'\n  condition: selection",
    'rule evil { strings: $a = "beacon" condition: $a }',
    "Look for Event ID 4624 with logon type 3",
    "Run netstat -anop on the host",
    "process.name: powershell.exe and event.code: 1",
    "```\nanything in a code block\n```",
    "#event_simpleName=ProcessRollup2",
]


@pytest.mark.parametrize("text", QUERIES)
def test_training_blocks_query_fingerprints(text):
    r = check("training", text, player_text="")
    assert not r.ok and any(h["rule"] == "query_fingerprint" for h in r.hits)


@pytest.mark.parametrize("text", QUERIES)
def test_guided_blocks_query_fingerprints(text):
    assert not check("guided", text, player_text="").ok


def test_training_technique_leakage():
    r = check("training", "This could be T1059.001; have you looked?", player_text="", technique_catalog=CATALOG)
    assert any(h["rule"] == "technique_leak" for h in r.hits)
    r = check(
        "training",
        "Is it really Spearphishing Attachment?",
        player_text="the mail had a docm",
        technique_catalog=CATALOG,
    )
    assert any(h["rule"] == "technique_leak" and h["detail"] == "T1566.001" for h in r.hits)
    # the player wrote it first: verification questions are allowed
    ok = check(
        "training",
        "What does T1059.001 require, and which evidence shows PowerShell was used?",
        player_text="I tagged T1059.001 powershell",
        technique_catalog=CATALOG,
    )
    assert ok.ok, ok.hits


def test_training_passes_socratic_questions():
    text = (
        "- Which process on the host made the connection, and is that normal for its role?\n"
        "- When did it start, and how often since?"
    )
    assert check("training", text, player_text="", technique_catalog=CATALOG).ok


def test_guided_candidates_limit():
    assert check("guided", "Candidates: T1059.001, T1566.001, T1021.002. Verify each.", player_text="").ok
    r = check("guided", "Candidates: T1059.001, T1566.001, T1021.002, T1110.", player_text="")
    assert any(h["rule"] == "too_many_candidates" for h in r.hits)


def test_operational_requires_evidence_for_findings():
    bad = check("operational", "The attacker moved laterally to FS-01. What account did they use?", player_text="")
    assert [h["rule"] for h in bad.hits] == ["unevidenced_finding"]
    good = check(
        "operational",
        "The attacker moved laterally to FS-01 [ev_01M39WC8GH6D0Z43HD7JVPTGBD]. What account did they use?",
        player_text="",
    )
    assert good.ok
    assert check(
        "operational",
        "DRAFT (Splunk): index=wineventlog EventCode=4624 | stats count by src. Verify the index name first.",
        player_text="",
    ).ok
    assert check("operational", "Was FS-01 compromised?", player_text="").ok


def test_redact_removes_offending_lines_only():
    text = "Ask Gold for help with syntax.\nTry index=main sourcetype=sysmon\nWhich host started it?"
    r = check("training", text, player_text="")
    out = redact("training", text, r)
    assert "index=main" not in out and "Which host started it?" in out and "[removed by the output guard]" in out
    text2 = "The attacker exfiltrated 400 MB. Which protocol carried it?"
    out2 = redact("operational", text2, check("operational", text2, player_text=""))
    assert out2 == "Which protocol carried it?"


def test_pii_redaction_round_trip():
    r = Redactor(True)
    red = r.redact("Mail j.moreno@corp.example or call 555-201-3344; SSN 123-45-6789")
    assert "j.moreno@corp.example" not in red and "555-201-3344" not in red and "123-45-6789" not in red
    assert r.restore(red) == "Mail j.moreno@corp.example or call 555-201-3344; SSN 123-45-6789"
    assert Redactor(False).redact("a@b.com") == "a@b.com"


@pytest.mark.parametrize(
    "text",
    ["select user, host from logons where x", r"look for \d{4}-\d{2} in the name", r"match (?:evil|bad)\.exe"],
    ids=["sql", "regex-digits", "regex-group"],
)
def test_training_blocks_sql_and_regex(text):
    result = check("training", text, player_text="")

    assert "query_fingerprint" in {h["rule"] for h in result.hits}


def test_training_ignores_technique_names_shorter_than_five_characters():
    result = check("training", "Is it tiny, or large?", player_text="", technique_catalog=[("T9999", "Tiny")])

    assert result.ok


@pytest.mark.parametrize(
    "citation",
    ["[crd_01M39WC8GH]", "[evt_01M39WC8GH]", "evidence #3", "card #12", "ev_01M39WC8GH6D0Z43HD7JVPTGBD"],
    ids=["card-id", "event-id", "evidence-number", "card-number", "full-id"],
)
def test_operational_accepts_every_citation_form(citation):
    result = check("operational", f"The attacker used PowerShell on FS-01 {citation}.", player_text="")

    assert result.ok


def test_pii_card_numbers_are_tokens():
    r = Redactor(True)

    red = r.redact("Card 4111 1111 1111 1111 and 4111111111111")

    assert ("4111" in red, "<CARD_1>" in red, "<CARD_2>" in red) == (False, True, True)
    assert r.restore(red) == "Card 4111 1111 1111 1111 and 4111111111111"


def test_pii_twelve_digits_are_not_a_card():
    red = Redactor(True).redact("ticket 411111111111")

    assert red == "ticket 411111111111"


@pytest.mark.parametrize("phone", ["(555) 201-3344", "+1 555.201.3345", "555-201-3346"])
def test_pii_phone_shapes(phone):
    red = Redactor(True).redact(f"Call {phone} today")

    assert red == "Call <PHONE_1> today"


# ---- what a disguise doesn't hide (normalized answers, other separators) ---------------------------


@pytest.mark.parametrize(
    "text",
    [
        "Could this be T-1110?",
        "Could this be t1110?",
        "Could this be T 1110?",
        "Could this be \uff341110?",  # a full-width T
        "Could this be T\u200b1110?",  # a zero-width space inside
        "Is it brute-force?",
        "Is it Brute_Force?",
        "Is it brute\u00adforce?",  # a soft hyphen inside
        "Look at SMB / Windows Admin Shares",
    ],
    ids=[
        "hyphen",
        "lower case",
        "space",
        "full-width",
        "zero-width space",
        "name with a hyphen",
        "name with an underscore",
        "name with a soft hyphen",
        "name spaced around a slash",
    ],
)
def test_training_catches_a_technique_written_another_way(text):
    r = check("training", normalize(text), player_text="", technique_catalog=CATALOG)

    assert any(h["rule"] == "technique_leak" for h in r.hits), text


def test_a_technique_the_team_wrote_another_way_is_theirs():
    r = check(
        "training",
        "What does T1110 require, and which failed logons show brute force?",
        player_text="we think this is t-1110, brute-force on the VPN",
        technique_catalog=CATALOG,
    )

    assert r.ok, r.hits


def test_guided_counts_the_candidates_across_an_answers_texts_and_redacts_each_that_offers_one():
    texts = ["Could it be T1059.001 or T1566.001?", "Which host?", "Or T1110, or T1059.001?\nAnd T1021.002?"]

    results = check_answer("guided", texts, player_text="")

    assert [len(r.hits) for r in results] == [1, 0, 1]
    assert results[0].hits[0]["match"] == "T1021.002, T1059.001, T1110, T1566.001"
    assert [redact("guided", t, r) for t, r in zip(texts, results)] == [
        REMOVED_LINE,
        "Which host?",
        f"{REMOVED_LINE}\n{REMOVED_LINE}",
    ]


def test_guided_three_candidates_across_an_answers_texts_are_allowed():
    assert all(r.ok for r in check_answer("guided", ["T1059.001 or T1566.001?", "Or T1110?"], player_text=""))


def test_guided_counts_a_candidate_written_two_ways_once():
    r = check("guided", "T1110, t-1110, T1059.001 or T1566.001?", player_text="")

    assert r.ok, r.hits


def test_normalize_folds_lookalikes_and_drops_invisible_characters():
    assert normalize("\uff34\uff11\uff10\uff15\uff19 and in\u200bvisible\u2060") == "T1059 and invisible"


@pytest.mark.parametrize(
    "text",
    [
        "Could this be T\u20101059?",  # a hyphen
        "Could this be T\u20111059?",  # a non-breaking hyphen
        "Could this be T\u20131059?",  # an en dash
        "Could this be T\u22121059?",  # a minus sign
        "Could this be T\u034f1059?",  # a combining grapheme joiner
        "Could this be T\ufe0f1059?",  # a variation selector
        "Could this be \u04221059?",  # a Cyrillic capital T
        "Could this be \u03a41059?",  # a Greek capital T
        "Could this be T\t1059?",
        "Could this be T.1059?",
        "Could this be T1059_?",
        "Could this be T\u0661\u0660\u0665\u0669?",  # Arabic-Indic digits
        "Is it brute\u2013force?",
        "Is it Brute\u2011Force?",
        "Is it brute\u2014force?",
        "Is it Brute\u034fForce?",
    ],
    ids=[
        "hyphen",
        "non-breaking hyphen",
        "en dash",
        "minus sign",
        "grapheme joiner",
        "variation selector",
        "Cyrillic T",
        "Greek T",
        "tab",
        "dot",
        "underscore after",
        "Arabic-Indic digits",
        "name with an en dash",
        "name with a non-breaking hyphen",
        "name with an em dash",
        "name with a grapheme joiner",
    ],
)
def test_training_catches_a_technique_disguised_with_dashes_lookalikes_or_invisible_marks(text):
    r = check("training", normalize(text), player_text="", technique_catalog=CATALOG)

    assert any(h["rule"] == "technique_leak" for h in r.hits), text


@pytest.mark.parametrize(
    "text",
    [
        "Which T-shirt size did the HR team order at 10:59?",
        "Was the task created at 2026-10-20T10:59:00Z or 20261020T105900Z?",
        "Did IT see 1059 failed logons, AT 1059 or ATT&CK 2024?",
        "Which host \u2014 the HR one \u2013 ran it first?",
        "Is the \u0422\u0435\u0441\u0442 folder new?",  # Cyrillic text with a capital T
    ],
    ids=["t-shirt and a time", "timestamps", "words ending in t", "dashes", "Cyrillic word"],
)
def test_training_does_not_read_ordinary_text_as_a_technique(text):
    r = check("training", normalize(text), player_text="", technique_catalog=CATALOG)

    assert r.ok, r.hits


def test_a_technique_the_team_wrote_with_compatibility_characters_is_theirs():
    catalog = [*CATALOG, ("T1041", "Exfiltration Over C2 Channel")]
    team = "Ex\ufb01ltration Over C2 Channel? or T\uff11\uff11\uff11\uff10 brute\u2013force"  # a ligature, wide digits

    r = check(
        "training",
        "Which upload shows Exfiltration Over C2 Channel, and does T1110 (Brute Force) fit?",
        player_text=team,
        technique_catalog=catalog,
    )

    assert r.ok, r.hits


def test_guided_counts_a_candidate_written_with_a_dash_or_lookalike_once():
    r = check("guided", "T1110, T\u20131110, \u04221110, T1059.001 or T1566.001?", player_text="")

    assert r.ok, r.hits


def test_the_answer_keeps_its_own_dashes_and_a_disguised_id_is_redacted_where_it_is():
    text = normalize("Which host \u2014 the HR one \u2014 ran it?\nCould it be T\u20131110?\nWhat changed?")

    out = redact("training", text, check("training", text, player_text="", technique_catalog=CATALOG))

    assert out == "Which host \u2014 the HR one \u2014 ran it?\n[removed by the output guard]\nWhat changed?"
