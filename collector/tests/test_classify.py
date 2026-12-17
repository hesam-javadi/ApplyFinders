import pytest

from applyfinders.adapters import SourceConfig
from applyfinders.classify import classify
from applyfinders.geo import country_from_location, to_country_code
from applyfinders.models import Posting
from applyfinders.pipeline import fingerprint, process


def make(title, description="", **hints):
    return Posting(source_id="t", external_id="1", url="https://x", title=title,
                   description=description, hints=hints)


@pytest.mark.parametrize("title, levels", [
    ("PhD Studentship: Quantum Benchmark", ["phd"]),
    ("Doktorand*in (m/w/d) Maschinelles Lernen", ["phd"]),
    ("Doctorant en chimie organique", ["phd"]),
    ("Promovendus Computational Biology", ["phd"]),
    ("Stipendiat i informatikk", ["phd"]),
    ("Contrato predoctoral en neurociencia", ["phd"]),
    ("Industridoktorand inom batteriteknik", ["phd"]),
    ("Postdoktor inom analys av partiella differentialekvationer", ["postdoc"]),
    ("Forskningsamanuenser inom AI och cybersäkerhet", ["ra"]),
    ("Forskningsingenjör i proteinkemi", ["ra"]),
    ("Biträdande universitetslektor i maskininlärning", ["faculty"]),
    ("Projektekonom", []),
    ("PostDoctoral Researcher in Zebrafish Heart Regeneration", ["postdoc"]),
    ("Research Fellow in Mathematical Modelling", ["postdoc"]),
    ("Postdoctoral Research Associate", ["postdoc", "ra"]),
    ("Marine Ecology Technician", ["ra"]),
    ("Research Software Engineer", ["ra"]),
    ("Lecturer/ Senior Lecturer in Early Years Education", ["faculty"]),
    ("ASSISTANT PROFESSOR 314.2026", ["faculty"]),
    ("Fully funded Master's scholarship in Data Science", ["masters", "scholarship"]),
    ("Finance Manager", []),
    ("Head of Maintenance", []),
])
def test_levels_from_title(title, levels):
    assert classify(make(title)).level == levels


def test_llm_in_title_is_not_a_masters_degree():
    assert "masters" not in classify(make("PhD in LLM safety")).level


def test_faculty_of_in_title_is_not_a_faculty_position():
    assert classify(make("PhD position, Faculty of Science")).level == ["phd"]


def test_masters_in_description_does_not_make_a_masters_posting():
    p = classify(make("Researcher in training", "Applicants need a Master's degree. PhD position."))
    assert p.level == ["phd"]


@pytest.mark.parametrize("title, description", [
    ("Projektekonom", "Du får stödja forskare, projektledare och chefer."),
    ("Programme Administrator", "You will support researchers and PhD students."),
])
def test_admin_jobs_mentioning_researchers_are_not_academic(title, description):
    assert classify(make(title, description)).level == []


def test_euraxess_profile_used_when_title_is_silent():
    p = classify(make("Research Grant (Ref. 2026)",
                      researcher_profiles=["First Stage Researcher (R1)"]))
    assert p.level == ["phd"]


def test_title_fields_beat_broad_department():
    p = classify(make("PhD Studentship: Quantum Benchmark", categories=["Physics and Astronomy"]))
    assert p.fields == ["phys.quantum"]


def test_department_used_when_title_has_no_field():
    p = classify(make("Research Assistant", categories=["Faculty of Health"]))
    assert p.fields == ["med"]


def test_description_needs_two_keywords():
    assert classify(make("PhD position", "Some history here.")).fields == []
    p = classify(make("PhD position", "We use deep learning and reinforcement learning."))
    assert p.fields == ["cs.ml"]
    assert p.keywords == ["deep learning", "reinforcement learning"]


@pytest.mark.parametrize("title, description, salary, funded", [
    ("PhD Studentship", "", None, True),
    ("PhD position", "This is a self-funded project.", None, False),
    ("PhD position", "Fully funded, but no stipend is self-funded", None, False),
    ("PhD position", "", None, None),
    ("Postdoc in Chemistry", "", None, True),
    ("PhD position", "", "£21,805 per annum", True),
])
def test_funded(title, description, salary, funded):
    hints = {"salary": salary} if salary else {}
    assert classify(make(title, description, **hints)).funded is funded


@pytest.mark.parametrize("text, code", [
    ("Spain", "ES"), ("Türkiye", "TR"), ("Turkey", "TR"), ("United Kingdom", "GB"),
    ("UK", "GB"), ("The Netherlands", "NL"), ("Czech Republic", "CZ"), ("DE", "DE"),
    ("Iran", "IR"), ("South Korea", "KR"), ("Atlantis", None), ("", None),
])
def test_country_codes(text, code):
    assert to_country_code(text) == code


@pytest.mark.parametrize("text, code", [
    ("Dublin", "IE"),
    ("Coventry, University of Warwick, Hybrid", None),
    ("Number of offers: 1, Spain, IDIBELL", "ES"),
    ("Leuven, Belgium", "BE"),
])
def test_country_from_location(text, code):
    assert country_from_location(text) == code


def test_process_uses_location_before_source_default():
    src = SourceConfig("jobsacuk", "jobsacuk", defaults={"country": "GB"})
    dublin = Posting("jobsacuk", "1", "https://x", "Lecturer", city="Dublin")
    exeter = Posting("jobsacuk", "2", "https://x", "Lecturer", city="Exeter")
    assert process(dublin, src).country == "IE"
    assert process(exeter, src).country == "GB"


def test_fingerprint_ignores_case_punctuation_and_source():
    a = Posting("euraxess", "1", "https://a", "PhD in Robotics!", institution="TU Delft")
    b = Posting("findaphd", "9", "https://b", "phd in robotics", institution="TU  Delft")
    assert fingerprint(a) == fingerprint(b)
    b.institution = "KTH"
    assert fingerprint(a) != fingerprint(b)


@pytest.mark.parametrize("title, fields", [
    ("Doktorand inom kvantmaskininlärning", ["cs.ml", "phys.quantum"]),
    ("Doktorand inom tillämpad matematik", ["math.applied"]),
    ("Postdoktor i simulering av värmeöverföring", ["eng.mechanical"]),
    ("Biträdande lektor i experimentell astrofysik", ["phys.astro"]),
    ("Doktorand inom filosofi", ["hum.philosophy"]),
])
def test_swedish_compound_fields(title, fields):
    assert classify(make(title)).fields == fields


def test_source_default_funded_fills_only_unknown():
    src = SourceConfig("varbi-kth", "rss", defaults={"country": "SE", "funded": True})
    unknown = Posting("varbi-kth", "1", "https://x", "Doktorand inom maskininlärning")
    selfpaid = Posting("varbi-kth", "2", "https://x", "PhD position", description="This is a self-funded project.")
    assert process(unknown, src).funded is True
    assert process(selfpaid, src).funded is False


@pytest.mark.parametrize("title, expected, not_expected", [
    ("Master of Arts: Industrial Design", "hum.design", "hum.arch"),
    ("MSc Architecture and Urban Design", "hum.arch", "hum.design"),
    ("PhD position in thin film solar cells", None, "hum.film"),
    ("Master's in Film Studies", "hum.film", None),
    ("Postdoc in chemical composition of aerosols", None, "hum.music"),
    ("MSc Power Systems Engineering", "eng.power", None),
    ("Doktorand i industridesign", "hum.design", None),
    ("Master's in Supply Chain Management", "econ.scm", None),
    ("LLM International Law", "law.intl", None),
])
def test_specific_fields(title, expected, not_expected):
    fields = classify(make(title)).fields
    if expected:
        assert expected in fields
    if not_expected:
        assert not_expected not in fields
