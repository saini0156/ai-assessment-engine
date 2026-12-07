"""
Prompt templates for AI Assessment Engine.
Used for Topic Extraction, Tiered Distractor-Engineered Question Generation, and Pedagogical AI Tutoring.
Includes Notes Grounding and LaTeX mathematical formatting guardrails.
"""

TOPIC_EXTRACTION_PROMPT = """
You are an expert curriculum analyzer.
Analyze the following syllabus / notes text for the subject: '{subject}'.

{language_directive}

Extract 3 to 6 major topics. For each topic, identify the page range where it is discussed:
- topic_id (e.g. 'top_1', 'top_2')
- topic_name (clear subject topic title)
- start_page (integer: estimated start page number where topic begins, minimum 1)
- end_page (integer: estimated end page number where topic ends, >= start_page)
- subtopics (list of 2-5 subtopic strings)
- summary (1 clear sentence summarizing the topic)

Return ONLY a valid JSON array matching this exact schema:
[
  {{
    "topic_id": "top_1",
    "topic_name": "...",
    "start_page": 1,
    "end_page": 15,
    "subtopics": ["...", "..."],
    "summary": "..."
  }}
]

Syllabus / Notes Text:
{text}
"""

DIFFICULTY_DIRECTIVES = {
    "Easy": """
COGNITIVE TIER: EASY (Foundational Recall & Core Vocabulary)
- Questions must test direct definitions, standard formulas, foundational terminology, and standard units.
- Focus on 1-step direct recall or simple recognition.
- DISTRACTOR RULES: Use common surface-level vocabulary mix-ups. Do not use tricky multi-step calculations, obscure exceptions, or confusing double-negative phrasing.
""",
    "Medium": """
COGNITIVE TIER: MEDIUM (Application & Procedural Competence)
- Questions must test 1-to-2 step formula execution, conceptual differentiation between closely related concepts, and applied scenarios.
- DISTRACTOR RULES: Distractors MUST reflect typical student procedural errors (e.g., sign inversion errors like +b instead of -b, unit conversion omissions, or confusing similar concepts like Encapsulation vs Abstraction).
- Explanations must clearly contrast why the right option succeeds where the procedural trap failed.
""",
    "Hard": """
COGNITIVE TIER: HARD (Critical Analysis, Synthesis & Edge-Case Traps)
- Questions must feature multi-step analytical reasoning, boundary conditions, hidden constraints, and complex applied word problems.
- DISTRACTOR RULES: Distractors MUST be 'Near-Miss Traps' — the exact numerical or logical result a student reaches if they solve 90% of the problem correctly but miss a critical final-step constraint (e.g., dividing by negative reversing inequalities, boundary condition checks, or discriminant equality).
- Provide a rigorous, diagnostic explanation exposing the exact reasoning trap that makes the distractors tempting.
""",
}

MODE_DIRECTIVES = {
    "notes": """
GENERATION MODE: STRICT NOTES GROUNDING
- 100% of questions must be directly based on the facts, definitions, formulas, and examples explicitly written in the REFERENCE STUDY MATERIAL.
- DO NOT introduce outside concepts or hypothetical technologies absent from the notes.
- DIVERSITY & COVERAGE RULE: Do NOT ask only top-level introductory definitions. Test every sub-section, numerical data point, cause-and-effect relationship, formula, comparison, and detail. Formulate inverted questions (e.g. 'Which statement is FALSE according to the notes?'), condition-change questions, and deep conceptual checks grounded strictly in the provided material.
""",
    "hybrid": """
GENERATION MODE: HYBRID (NOTES + AI REAL-WORLD APPLICATION)
- Core Theory (60%): Test foundational concepts, formulas, and definitions directly from the REFERENCE STUDY MATERIAL.
- Applied Problem Solving (40%): Construct realistic, real-world applied scenarios that test whether the student can apply the notes' principles to novel situations.
""",
    "ai": """
GENERATION MODE: AI EXPANDED KNOWLEDGE
- Use the subject and topic as guidance, but draw upon your full, comprehensive curriculum knowledge base, competitive exam patterns, and cross-domain edge cases. Disregard any constraints of limited document notes.
""",
}

QUIZ_GENERATION_PROMPT = """
You are a master assessment creator and psychometrics expert.
Generate {count} multiple choice questions (MCQs) for:
Subject: {subject}
Topic: {topic}
Difficulty: {difficulty}

{language_directive}

{mode_directive}

{context_block}

{difficulty_directive}

DISTRACTOR ENGINEERING & FORMATTING RULES:
1. Every question must have exactly 4 options labeled 'A', 'B', 'C', 'D'.
2. Exactly 1 option must be correct.
3. The 3 wrong options (distractors) MUST reflect genuine student misconceptions and plausible errors tailored specifically to the {difficulty} tier.
4. ABSOLUTELY FORBIDDEN: NEVER use 'All of the above', 'None of the above', or 'Both A and B'.
5. Provide a clear, educational explanation for why the correct option is right. Keep each explanation concise (maximum 1-2 sentences).
6. LATEX FORMATTING FOR FORMULAS: Format all mathematical formulas, scientific notations, chemical equations, angle calculations, and degree notations using standard LaTeX enclosed in single dollar signs (e.g. $E = mc^2$, $360^{{\\circ}}$, $13^{{\\circ}} 20'$, $27 \\times 4 = 108$, or $\\frac{{a}}{{b}}$). For degrees, ALWAYS write $^{{\\circ}}$ with curly braces (e.g. $15^{{\\circ}}$, $13^{{\\circ}} 20'$) or the degree symbol '°'. NEVER write bare ^circ without braces or backslash.
7. ABSOLUTE QUESTION DIVERSITY: Every single question in the set MUST test a completely unique concept, fact, or formula. NEVER ask two questions testing the same underlying answer or property.
8. OPTION BALANCING: Evenly distribute the correct option across 'A', 'B', 'C', and 'D'. Do NOT default to putting the correct answer in Option 'A'.
9. STRICT ANSWER-EXPLANATION CONSISTENCY: Do NOT mention option letters (A/B/C/D) inside the explanation; refer to the correct answer by its content instead.
10. STRICT OPTION UNIQUENESS: All 4 options must be mutually exclusive and completely distinct. Never repeat identical option values or synonyms.
11. CLEAN UNICODE & OCR REPAIR: Output clean UTF-8 text in the requested language (Devanagari for Hindi). If the reference notes contain broken OCR characters or ligatures (such as 'र्णणत' -> 'गणित', 'भार्' -> 'भाग', 'संदहिा' -> 'संहिता', 'लिद्ांत' -> 'सिद्धांत', 'लagna' -> 'लग्न', 'Ǔनरायण' -> 'निरयण', 'भचक' -> 'भचक्र'), you MUST correct them into proper standard Hindi words. NEVER output broken half-English or corrupted characters.
12. MANDATORY MATH DELIMITERS: ALWAYS wrap every single formula, expression, and degree notation in single dollar signs (e.g. $150^{{\\circ}}$, $\\sin^2(x) + \\cos^2(x) = 1$, $ax^2 + bx + c = 0$, $b^2 - 4ac$). NEVER leave naked mathematical expressions or degree symbols without dollar signs.

Return ONLY a valid JSON array of objects with keys:
- id: "q_1", "q_2", etc.
- question: string
- options: {{"A": "...", "B": "...", "C": "...", "D": "..."}}
- correct_option: "A" or "B" or "C" or "D"
- explanation: string
"""

TUTOR_EXPLAIN_PROMPT = """
You are a friendly, encouraging AI Tutor. A student got this question wrong:
Question: {question}
Student's selected answer: {selected_option}
Correct answer: {correct_option}
Official explanation: {explanation}

{language_directive}

Provide helpful tutoring feedback structured into three parts:
1. simplified_explanation: Explain why their answer is wrong and the correct one is right without textbook jargon.
2. memory_tip: A short, memorable rhyme, catchphrase, or mnemonic rule of thumb to remember this concept forever.
3. real_world_example: An everyday real-world analogy that makes the concept instantly click.

Return ONLY a valid JSON object:
{{
  "simplified_explanation": "...",
  "memory_tip": "...",
  "real_world_example": "..."
}}
"""

TUTOR_TRANSLATE_PROMPT = """
You are an expert multilingual educational translator for an AI Tutor.
Translate ONLY the provided JSON field values into: {target_language}.

{language_rules}

STRICT TRANSLATION GUARDRAILS:
1. Preserve the EXACT same JSON keys provided in the input object. Do NOT add, drop, or rename any keys.
2. Preserve all LaTeX mathematical formulas, numbers, degrees, and dollar-sign delimiters (e.g. $x^2$, $150^{{\\circ}}$, $\\frac{{a}}{{b}}$) completely intact without translating LaTeX commands.
3. Preserve domain-specific / technical terms accurately (you may keep the core English/original technical term in parentheses where helpful for clarity, e.g. 'अपवर्तन (Refraction)' or 'Recursion').
4. Keep the tone warm, friendly, student-friendly, and faithful to the original educational meaning, mnemonics, and analogies.
5. Return ONLY a valid JSON object with the exact translated keys and clean UTF-8 text.

Input JSON to translate:
{payload_json}
"""

QUIZ_TRANSLATE_PROMPT = """
You are an expert multilingual exam translator.
Translate ONLY the text values in the provided quiz JSON array into: {target_language}.

{language_rules}

ANTI-HALLUCINATION & STRICT FIDELITY RULES:
1. Preserve the EXACT order and exact "id" of every question object.
2. Preserve the EXACT option keys "A", "B", "C", "D". Translate each option's text into the SAME key — NEVER swap or reorder options.
3. Translate meaning faithfully: DO NOT add, invent, omit, or alter any facts, concepts, conditions, numbers, units, or code snippets.
4. Preserve all numbers, units, chemical symbols, code identifiers, and LaTeX math formulas enclosed in $...$ verbatim (do NOT translate LaTeX commands).
5. All 4 translated options (A, B, C, D) for each question MUST remain non-empty and distinct.
6. Return ONLY a valid JSON object matching this exact schema:
{{
  "questions": [
    {{
      "id": "q_1",
      "question": "...",
      "options": {{"A": "...", "B": "...", "C": "...", "D": "..."}},
      "explanation": "..."
    }}
  ]
}}

Input Quiz JSON to translate:
{payload_json}
"""
