import io
import uuid

from app.models.user import User
from app.services.auth_service import create_access_token, hash_password
from app.services.llm_service import llm_service
from app.services.podcast_service import sample_representative_chunks
from app.services.storage_service import storage_service


def _make_user_headers(db, role: str = "student") -> dict:
    user = User(
        id=str(uuid.uuid4()),
        full_name=f"Podcast {role.title()}",
        email=f"pod_{role}_{uuid.uuid4().hex[:6]}@example.com",
        hashed_password=hash_password("pass12345"),
        role=role,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token({"sub": user.id, "email": user.email, "role": user.role})
    return {"Authorization": f"Bearer {token}"}


def test_sample_representative_chunks_captures_start_middle_end():
    chunks = [f"SECTION_{i} " + ("content " * 60) for i in range(120)]
    sampled = sample_representative_chunks(chunks, max_chars=4000)
    assert len(sampled) <= 4000
    assert "SECTION_0 " in sampled
    assert "SECTION_119 " in sampled
    assert len(sampled) > 1000


def test_podcast_requires_auth_and_source(client, db):
    res_unauth = client.post("/api/v1/podcast/generate", json={"subject": "Physics"})
    assert res_unauth.status_code == 401

    headers = _make_user_headers(db, "student")
    res_empty = client.post("/api/v1/podcast/generate", headers=headers, json={})
    assert res_empty.status_code == 422


def test_private_pdf_podcast_isolation_and_lifecycle(client, db, monkeypatch):
    monkeypatch.setattr(llm_service, "groq_pool", type("EmptyPool", (), {"total_keys": staticmethod(lambda: 0)})())
    monkeypatch.setattr(llm_service, "gemini_keys", [])

    student_a = _make_user_headers(db, "student")
    student_b = _make_user_headers(db, "student")

    # Student A uploads a private note
    notes = (
        b"Electrostatics Unit 1: Coulomb force is inversely proportional to square of distance.\n"
        b"Gauss Law states that electric flux equals enclosed charge divided by epsilon zero.\n"
        b"Capacitors store electrostatic potential energy inside the dielectric field."
    )
    unique_phone = f"91{uuid.uuid4().int % 10**8:08d}"
    up_res = client.post(
        "/api/v1/syllabus/upload-my-pdf",
        headers=student_a,
        data={"subject": f"My Private Physics {uuid.uuid4().hex[:4]}", "phone": unique_phone},
        files={"file": ("electrostatics.txt", io.BytesIO(notes), "text/plain")},
    )
    assert up_res.status_code == 200
    doc_id = up_res.json()["document_id"]

    # Student A generates Hinglish podcast
    gen_res = client.post(
        "/api/v1/podcast/generate",
        headers=student_a,
        json={"document_id": doc_id, "language": "Hinglish"},
    )
    assert gen_res.status_code == 200
    ep = gen_res.json()
    assert ep["is_private"] is True
    assert ep["source_type"] == "student_private"
    assert ep["document_id"] == doc_id
    assert ep["language"] == "Hinglish"
    assert ep["cached"] is False
    assert ep["tts_fallback"] == "browser_speech"
    assert len(ep["dialogue"]) >= 4
    assert len(ep["key_takeaways"]) >= 1
    combined_spoken = " ".join(line["text"] for line in ep["dialogue"]).lower()
    assert "coulomb" in combined_spoken or "gauss" in combined_spoken
    assert "10-question" not in combined_spoken and "mcq" not in combined_spoken
    episode_id = ep["id"]

    # Student A already used 1/1 personal podcast slot -> 2nd distinct private podcast blocked (402)
    lib_a = client.get("/api/v1/podcast/library", headers=student_a).json()
    assert lib_a["private_podcast_limit"] == 1
    assert lib_a["private_podcasts_used"] == 1
    assert lib_a["can_create_private_podcast"] is False
    assert lib_a["my_private_podcast"]["id"] == episode_id

    second_res = client.post(
        "/api/v1/podcast/generate",
        headers=student_a,
        json={"document_id": doc_id, "language": "English"},
    )
    assert second_res.status_code == 402

    # Student B is blocked from Student A's private document & episode
    assert client.post(
        "/api/v1/podcast/generate",
        headers=student_b,
        json={"document_id": doc_id, "language": "Hinglish"},
    ).status_code == 403
    assert client.get(f"/api/v1/podcast/episodes/{episode_id}", headers=student_b).status_code == 403
    assert client.delete(f"/api/v1/podcast/episodes/{episode_id}", headers=student_b).status_code == 403

    list_b = client.get("/api/v1/podcast/episodes", headers=student_b).json()
    assert all(item["id"] != episode_id for item in list_b)

    list_a = client.get("/api/v1/podcast/episodes", headers=student_a).json()
    assert any(item["id"] == episode_id for item in list_a)

    # Admin default /episodes view stays scoped to admin uploads (does not leak private student podcasts)
    admin = _make_user_headers(db, "admin")
    list_admin = client.get("/api/v1/podcast/episodes", headers=admin).json()
    assert all(item["id"] != episode_id for item in list_admin)

    # Owner deletes episode cleanly -> frees their 1 private podcast slot
    del_res = client.delete(f"/api/v1/podcast/episodes/{episode_id}", headers=student_a)
    assert del_res.status_code == 200
    assert client.get(f"/api/v1/podcast/episodes/{episode_id}", headers=student_a).status_code == 404
    lib_after = client.get("/api/v1/podcast/library", headers=student_a).json()
    assert lib_after["private_podcasts_used"] == 0
    assert lib_after["can_create_private_podcast"] is True


def test_public_podcast_caching_and_audio_storage_mock(client, db, monkeypatch):
    admin = _make_user_headers(db, "admin")
    student_1 = _make_user_headers(db, "student")
    student_2 = _make_user_headers(db, "student")

    subj_name = f"Panchang Audio {uuid.uuid4().hex[:5]}"
    up_res = client.post(
        "/api/v1/syllabus/upload-pdf",
        headers=admin,
        data={"subject": subj_name},
        files={
            "file": (
                "panchang.txt",
                io.BytesIO(
                    b"Unit 1: Tithi and Nakshatra\n"
                    b"One lunar Tithi equals exactly 12 degrees of separation between Moon and Sun.\n"
                    b"There are 27 Nakshatras spanning 13 degrees 20 minutes each across the zodiac."
                ),
                "text/plain",
            )
        },
    )
    assert up_res.status_code == 200
    doc_id = up_res.json()["document_id"]

    llm_calls = {"count": 0}

    def fake_script(subject, topic, notes_text, language="Hinglish", focus_prompt=None):
        llm_calls["count"] += 1
        return {
            "title": "Lunar Tithi in 3 Minutes",
            "summary": "Quick revision of Tithi degrees and Nakshatra spans.",
            "key_takeaways": ["1 Tithi = 12 degrees", "27 Nakshatras = 13d20m each"],
            "dialogue": [
                {"speaker": "Riya", "voice_hint": "female", "text": "Today we revise Lunar Tithi and Nakshatra rules."},
                {"speaker": "Kabir", "voice_hint": "male", "text": "Remember 1 Tithi is 12 degrees of Sun-Moon separation!"},
            ],
        }

    async def fake_synth(dialogue, language="Hinglish"):
        return b"FAKE_MP3_BYTES_HEADER", 42

    uploaded_keys = []
    deleted_keys = []
    monkeypatch.setattr(llm_service, "generate_podcast_script", fake_script)
    monkeypatch.setattr("app.api.podcast.synthesize_podcast_mp3", fake_synth)
    monkeypatch.setattr(storage_service, "is_configured", lambda: True)
    monkeypatch.setattr(
        storage_service,
        "upload_bytes",
        lambda key, content, content_type="audio/mpeg": uploaded_keys.append((key, content_type)) or key,
    )
    monkeypatch.setattr(
        storage_service,
        "create_signed_url",
        lambda key, expires_in=3600: f"https://cdn.example.com/{key}?exp={expires_in}",
    )
    monkeypatch.setattr(
        storage_service,
        "delete_object",
        lambda key: deleted_keys.append(key) or True,
    )

    r1 = client.post(
        "/api/v1/podcast/generate",
        headers=student_1,
        json={"document_id": doc_id, "language": "English"},
    )
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["cached"] is False
    assert b1["audio_available"] is True
    assert b1["tts_fallback"] == "mp3_stream"
    assert b1["audio_duration_seconds"] == 42
    assert b1["audio_url"].startswith("https://cdn.example.com/podcasts/")
    assert llm_calls["count"] == 1
    assert len(uploaded_keys) == 1 and uploaded_keys[0][1] == "audio/mpeg"

    # Second student requests same public doc + language -> cache hit (0 extra LLM/TTS calls!)
    r2 = client.post(
        "/api/v1/podcast/generate",
        headers=student_2,
        json={"document_id": doc_id, "language": "English"},
    )
    assert r2.status_code == 200
    b2 = r2.json()
    assert b2["cached"] is True
    assert b2["id"] == b1["id"]
    assert llm_calls["count"] == 1

    # Both Admin and Student see the Admin-uploaded curriculum podcast in /library & /episodes
    admin_lib = client.get("/api/v1/podcast/library", headers=admin).json()
    assert any(p["id"] == b1["id"] and p["source_type"] == "admin" for p in admin_lib["admin_podcasts"])
    student_lib = client.get("/api/v1/podcast/library", headers=student_2).json()
    assert any(p["id"] == b1["id"] for p in student_lib["admin_podcasts"])

    # Admin deletes episode and removes Supabase MP3 object
    del_res = client.delete(f"/api/v1/podcast/episodes/{b1['id']}", headers=admin)
    assert del_res.status_code == 200
    assert del_res.json()["audio_deleted"] is True
    assert len(deleted_keys) == 1


def test_full_pdf_feynman_study_cards_and_document_topics(client, db, monkeypatch):
    monkeypatch.setattr(llm_service, "groq_pool", type("EmptyPool", (), {"total_keys": staticmethod(lambda: 0)})())
    monkeypatch.setattr(llm_service, "gemini_keys", [])

    # Check window splitting covers start, middle, and end on large PDFs
    long_text = ("BEGINNING_CONCEPT " * 250) + ("MIDDLE_CONCEPT " * 250) + ("ENDING_CONCEPT " * 250)
    windows = llm_service._split_note_windows(long_text, window_chars=3000, max_windows=4)
    assert len(windows) >= 3
    assert "BEGINNING_CONCEPT" in windows[0]
    assert "ENDING_CONCEPT" in windows[-1]

    s1 = _make_user_headers(db, "student")
    s2 = _make_user_headers(db, "student")
    phone = f"94{uuid.uuid4().int % 10**8:08d}"

    up = client.post(
        "/api/v1/syllabus/upload-my-pdf",
        headers=s1,
        data={"subject": f"Thermodynamics {uuid.uuid4().hex[:4]}", "phone": phone},
        files={
            "file": (
                "thermo.txt",
                io.BytesIO(
                    b"First law of thermodynamics states internal energy change equals heat minus work. "
                    b"Entropy measures disorder in isolated systems during spontaneous irreversible processes. "
                    b"Carnot engine efficiency depends strictly on source and sink temperatures."
                ),
                "text/plain",
            )
        },
    )
    assert up.status_code == 200
    doc_id = up.json()["document_id"]

    # Topic endpoint works for owner and rejects other students (403)
    t_owner = client.get(f"/api/v1/podcast/document-topics/{doc_id}", headers=s1)
    assert t_owner.status_code == 200
    assert isinstance(t_owner.json(), list)
    assert client.get(f"/api/v1/podcast/document-topics/{doc_id}", headers=s2).status_code == 403

    pod = client.post(
        "/api/v1/podcast/generate",
        headers=s1,
        json={"document_id": doc_id, "language": "English"},
    )
    assert pod.status_code == 200
    body = pod.json()
    assert len(body["keywords"]) > 0
    assert len(body["main_sections"]) > 0
    assert len(body["study_cards"]) > 0
    assert body["study_cards"][0]["simple_explanation"]

    # Re-fetching episode preserves study_cards cleanly
    fetched = client.get(f"/api/v1/podcast/episodes/{body['id']}", headers=s1)
    assert fetched.status_code == 200
    assert len(fetched.json()["study_cards"]) == len(body["study_cards"])


def test_key_pool_429_cooldown_and_podcast_dict_unwrap_max_two_calls(monkeypatch):
    from app.services.llm_service import GroqKeyPool, llm_service

    pool = GroqKeyPool(["k1", "k2"])
    pool.mark_rate_limited("k1", 60.0)
    assert pool.get_rotated_keys()[0] == "k2"

    calls = []

    def fake_call_groq(prompt, system_message="", temperature=0.7, unwrap_list=True):
        assert unwrap_list is False
        calls.append({"prompt_len": len(prompt), "unwrap_list": unwrap_list})
        if len(calls) == 1:
            return {
                "core_summary": "Overview of thermodynamics laws and entropy.",
                "keywords": ["Thermodynamics", "Entropy", "Enthalpy"],
                "main_sections": [
                    {
                        "heading": "First Law",
                        "key_points": ["Energy conservation", "Internal energy"],
                        "exam_tip": "Track sign of work done.",
                        "simple_explanation": "Energy just changes form.",
                        "real_world_example": "A car engine turning fuel into motion.",
                    }
                ],
                "study_cards": [
                    {
                        "concept": "First Law",
                        "core_idea": "Energy cannot be created or destroyed.",
                        "simple_explanation": "Total energy stays constant.",
                        "real_world_example": "Heating water in a closed kettle.",
                        "exam_trap": "Watch heat vs work sign conventions.",
                    }
                ],
                "student_takeaways": ["Conservation of energy"],
            }
        return {
            "title": "Thermodynamics Deep Dive",
            "summary": "Covers the first law and entropy.",
            "key_takeaways": ["Energy conservation"],
            "dialogue": [
                {"speaker": "Riya", "voice_hint": "female", "text": "Welcome to our notes breakdown!"},
                {"speaker": "Aarav", "voice_hint": "male", "text": "Let's start with the First Law."},
            ],
        }

    monkeypatch.setattr(llm_service.groq_pool, "keys", ["fake-groq-key"])
    monkeypatch.setattr(llm_service, "_call_groq", fake_call_groq)

    long_notes = ("Thermodynamics studies heat, work, temperature, and entropy. " * 250)
    assert len(long_notes) > 10000

    result = llm_service.generate_podcast_script(
        subject="Physics",
        topic="Thermodynamics",
        notes_text=long_notes,
        language="English",
    )

    assert len(calls) == 2
    assert len(result["study_cards"]) == 1
    assert result["keywords"] == ["Thermodynamics", "Entropy", "Enthalpy"]
    assert len(result["dialogue"]) == 2
