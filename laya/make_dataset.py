"""Build the Pariksha intent dataset for fine-tuning Laya.

Writes data/train.jsonl (templated, English + Hinglish + Hindi) and data/eval.jsonl
(hand-written messages that do not come from the training templates).
Each row is Laya's {state, questions, expected} format.

    python make_dataset.py
"""
import json
import random
from pathlib import Path

HERE = Path(__file__).parent
QUESTION = json.loads((HERE / "intent_question.json").read_text(encoding="utf-8"))
rng = random.Random(7)
pick = rng.choice

CLASSES = ["9", "10", "10th", "9th", "X", "IX"]
SUBJECTS = ["science", "maths", "mathematics", "social science", "SST", "history", "geography", "civics", "economics", "english", "hindi", "physics", "chemistry", "biology"]
CHAPTERS = [
    "electricity", "acids bases and salts", "chemical reactions and equations", "life processes", "light reflection and refraction",
    "the human eye", "heredity", "carbon and its compounds", "metals and non metals", "magnetic effects of current", "our environment",
    "control and coordination", "how do organisms reproduce", "real numbers", "polynomials", "quadratic equations", "arithmetic progressions",
    "triangles", "coordinate geometry", "trigonometry", "circles", "surface areas and volumes", "statistics", "probability",
    "linear equations in two variables", "nationalism in india", "rise of nationalism in europe", "federalism", "power sharing",
    "political parties", "sectors of the indian economy", "money and credit", "development", "resources and development", "water resources",
    "agriculture", "manufacturing industries", "the french revolution", "motion", "force and laws of motion", "gravitation", "work and energy",
    "sound", "atoms and molecules", "structure of the atom", "tissues", "matter in our surroundings", "number systems", "heron's formula",
    "lines and angles", "a letter to god", "the proposal", "first flight", "chapter 11", "chapter 3", "ch 5", "chapters 1 to 4",
]
MARKS = ["20", "25", "30", "40", "50", "60", "70", "80", "100"]
KINDS = ["question paper", "test paper", "unit test", "sample paper", "model paper", "worksheet", "exam paper", "mock test",
         "periodic test", "half yearly paper", "pre-board paper", "class test", "assessment", "practice paper"]
LEVELS = ["easy", "medium", "hard", "tough", "moderate", "difficult", "simple", "mixed difficulty"]
TIMES = ["1 hour", "2 hours", "3 hours", "40 minutes", "90 minutes"]
NUMS = ["5", "10", "15", "20", "8"]

HI_SUBJECTS = ["विज्ञान", "गणित", "सामाजिक विज्ञान", "हिंदी", "इतिहास", "भूगोल"]
HI_CHAPTERS = ["विद्युत", "अम्ल क्षारक एवं लवण", "रासायनिक अभिक्रियाएँ एवं समीकरण", "जैव प्रक्रम", "प्रकाश परावर्तन तथा अपवर्तन",
               "मानव नेत्र", "आनुवंशिकता", "बहुपद", "द्विघात समीकरण", "त्रिकोणमिति", "वृत्त", "सांख्यिकी", "प्रायिकता",
               "भारत में राष्ट्रवाद", "संघवाद", "गति", "गुरुत्वाकर्षण", "ध्वनि", "परमाणु एवं अणु"]
HI_CONCEPTS = ["प्रकाश का अपवर्तन", "ओम का नियम", "प्रकाश संश्लेषण", "संघवाद", "अम्ल वर्षा", "विद्युत धारा", "जड़त्व",
               "पाइथागोरस प्रमेय", "लोकतंत्र", "उदासीनीकरण अभिक्रिया", "प्रतिरोधकता", "समांतर श्रेढ़ी", "वाष्पीकरण"]

CONCEPTS = [
    "ohm's law", "photosynthesis", "refraction of light", "electric current", "resistivity", "a neutralisation reaction", "an exothermic reaction",
    "the pH scale", "corrosion", "rancidity", "a covalent bond", "a homologous series", "the reflex arc", "a nephron", "double fertilisation",
    "mendel's law of segregation", "the ozone layer", "a food chain", "federalism", "power sharing", "the non-cooperation movement",
    "the civil disobedience movement", "the treaty of vienna", "globalisation", "the formal sector", "double coincidence of wants",
    "sustainable development", "the green revolution", "euclid's division lemma", "an arithmetic progression", "the discriminant",
    "the pythagoras theorem", "a tangent to a circle", "the median of grouped data", "newton's first law", "inertia",
    "acceleration due to gravity", "kinetic energy", "an echo", "isotopes", "valency", "osmosis", "a prokaryotic cell", "brownian motion",
    "sublimation", "evaporation", "the power of a lens", "dispersion of light", "electromagnetic induction", "a solenoid",
]
PAIRS = [("series", "parallel circuits"), ("acids", "bases"), ("metals", "non-metals"), ("mitosis", "meiosis"), ("speed", "velocity"),
         ("mass", "weight"), ("arteries", "veins"), ("federal", "unitary government"), ("primary", "secondary sector"),
         ("renewable", "non-renewable resources"), ("concave", "convex mirror"), ("ac", "dc current"), ("isotopes", "isobars")]
PHENOMENA = ["a wire get hot when current flows through it", "the sky look blue", "a pencil look bent in water", "the sun look red at sunrise",
             "stars twinkle", "iron rust", "milk turn sour", "ice float on water", "a fuse melt", "we see a rainbow after rain",
             "copper turn green", "the danger sign show a high voltage"]
PROCESSES = ["plants make food", "the human eye focus on objects", "an electric motor work", "a fuse work", "the heart pump blood",
             "kidneys filter blood", "an electric generator work", "banks create money", "the eye see colours", "a dry cell work"]
MATH = ["solve x^2 - 5x + 6 = 0", "find the zeroes of x^2 + 7x + 10", "find the sum of the first 20 terms of the AP 3, 7, 11",
        "find the distance between the points (2, 3) and (5, 7)", "prove that root 2 is irrational", "find the HCF of 96 and 404",
        "what is the value of sin 30 + cos 60", "if tan A = 3/4 find sin A", "find the area of a circle of radius 7 cm",
        "a ladder 10 m long reaches a window 8 m high, how far is its foot from the wall", "find the 10th term of the AP 2, 5, 8",
        "solve 2x + 3y = 11 and 3x - 2y = 4", "find the mean of 4, 8, 15, 16, 23, 42", "what is the probability of getting a head"]
POEMS = ["fire and ice", "dust of snow", "a tiger in the zoo", "the ball poem", "the road not taken", "wind", "amanda", "fog"]
STORIES = ["a letter to god", "the proposal", "the thief's story", "the necklace", "bholi", "the sermon at benares", "mijbil the otter"]
CHARACTERS = ["Lencho", "Anne Frank", "Valli", "Bholi", "Matilda", "Hari Singh", "Mandela"]


def fill(template: str) -> str:
    a, b = pick(PAIRS)
    return template.format(
        cls=pick(CLASSES), subj=pick(SUBJECTS), ch=pick(CHAPTERS), marks=pick(MARKS), kind=pick(KINDS), lvl=pick(LEVELS),
        time=pick(TIMES), n=pick(NUMS), hs=pick(HI_SUBJECTS), hc=pick(HI_CHAPTERS), hk=pick(HI_CONCEPTS), hk2=pick(HI_CONCEPTS),
        c=pick(CONCEPTS), a=a, b=b, ph=pick(PHENOMENA), pr=pick(PROCESSES), m=pick(MATH), poem=pick(POEMS), story=pick(STORIES),
        char=pick(CHARACTERS),
    )


TEMPLATES = {
    "paper_request": [
        "{marks} marks class {cls} {subj} on {ch}, {lvl}", "make a {marks} mark {kind} for class {cls} {subj} {ch}",
        "I need a {kind} for class {cls} {subj} with answer key", "generate class {cls} {subj} paper {ch} {lvl}",
        "{marks} marks {kind} on {ch}", "create a question paper of {marks} marks from {ch}", "set a {time} test on {ch} for class {cls}",
        "prepare a CBSE pattern {kind} for {subj}", "half yearly exam paper class {cls} {subj} {marks} marks",
        "unit test on {ch} with MCQs and case studies", "make a {lvl} {kind} on {ch} for my students",
        "can you prepare a {kind} for class {cls}, {ch}, {marks} marks", "paper with answer key on {ch}",
        "I want to set a {marks} marks paper for {subj}, {lvl} level", "design a {kind} covering {ch} and {ch}",
        "class {cls} {subj} {kind} {marks} marks {time}", "need a printable {kind} for {ch}",
        "make me an exam for class {cls} {subj}, {marks} marks, CBSE pattern", "full syllabus {kind} for class {cls} {subj}",
        "{kind} for tomorrow's class on {ch}, {marks} marks", "question paper banana hai {ch} ka {marks} marks",
        "class {cls} {subj} ka paper bana do {marks} marks", "{ch} pe {marks} marks ka test banao",
        "mujhe {subj} ka sample paper chahiye answer key ke saath", "{marks} number ka paper chahiye {ch} se",
        "ek unit test bana do {ch} ka", "कक्षा {cls} {hs} का {marks} अंकों का प्रश्न पत्र बनाओ", "{hc} पर एक टेस्ट पेपर तैयार करें",
        "{marks} अंकों का प्रश्न पत्र बना दीजिए", "{hs} का नमूना प्रश्न पत्र उत्तर कुंजी के साथ बनाइए", "{hc} से {marks} अंक का यूनिट टेस्ट बनाओ",
    ],
    "practice_quiz": [
        "quiz me on {ch}", "give me {n} MCQs on {ch}", "give me {n} practice questions on {ch}", "test my knowledge of {ch}",
        "ask me {n} questions on {ch}", "I want to practice {ch}", "start a practice quiz on {ch}", "let me practise some {subj} questions",
        "can you quiz me on {ch}", "quick quiz on {ch} please", "I want to revise {ch} by answering questions", "check how well I know {ch}",
        "give me a mock quiz for {subj}", "ask me some tricky questions from {ch}", "one question at a time on {ch}", "quiz me",
        "let's do a quiz on {subj}", "MCQ practice {ch}", "my exam is tomorrow, quiz me on {ch}", "I want to solve {n} questions of {ch}",
        "practice round on {ch}", "test me on {subj} chapter {n}", "mujhe {ch} pe quiz chahiye", "{ch} ke {n} sawal pucho",
        "{ch} ki practice karwao", "quiz lo {ch} ka", "mujhse {ch} ke questions pucho", "मुझे {hc} पर प्रश्नोत्तरी चाहिए",
        "{hc} के {n} प्रश्न पूछो", "{hc} का अभ्यास करवाइए", "मेरी {hc} की तैयारी जाँचो", "मुझसे {hc} पर बहुविकल्पीय प्रश्न पूछो",
    ],
    "doubt": [
        "what is {c}", "what is meant by {c}", "define {c}", "explain {c}", "explain {c} with an example", "can you explain {c} in simple words",
        "I don't understand {c}", "tell me about {c}", "why is {c} important", "difference between {a} and {b}", "compare {a} and {b}",
        "how is {a} different from {b}", "why does {ph}", "how does {pr}", "{m}", "how do I {m}", "summarise the poem {poem}",
        "what is the theme of {story}", "what is the message of {story}", "explain the poem {poem}", "character sketch of {char}",
        "give an example of {c}", "what are the uses of {c}", "state {c}", "{c} kya hai", "{c} samjhao", "{c} ka matlab kya hai",
        "{a} aur {b} mein kya antar hai", "ye sawal kaise solve kare: {m}", "{c} ke bare mein batao", "{hk} क्या है?", "{hk} को समझाइए",
        "{hk} और {hk2} में क्या अंतर है?", "{hk} का एक उदाहरण दीजिए",
    ],
    "greeting_help": [
        "hi", "hello", "hey", "hii", "hey there", "good morning", "good evening", "namaste", "thanks", "thank you", "thanks a lot",
        "thank you so much", "ok thanks", "great, thanks", "bye", "see you", "what can you do", "how do I use this", "how does this work",
        "who are you", "what is pariksha", "help", "help me", "can you help me", "what are your features", "how do I make a paper here",
        "how do I ask a doubt", "is this free", "are you a bot", "hello pariksha", "good afternoon", "ok", "cool", "kaise use karu",
        "tum kya kar sakte ho", "shukriya", "dhanyawad", "namaste ji", "नमस्ते", "धन्यवाद", "आप क्या कर सकते हैं?", "इसका उपयोग कैसे करें?",
        "शुक्रिया", "आप कौन हैं?",
    ],
    "out_of_scope": [
        "who won the cricket match yesterday", "recommend a good movie", "what is the price of bitcoin", "write me a love poem", "tell me a joke",
        "what's the weather today", "book a cab to the airport", "write python code to sort a list", "show me the latest news",
        "best phone under 20000", "who will win the election", "order a pizza", "play some music", "what is the IPL score",
        "suggest a birthday gift for my mom", "how to lose weight fast", "translate good night to french", "what is the share price of reliance",
        "plan a trip to goa", "write a rap song", "recommend a netflix series", "what's trending on instagram", "how to make biryani",
        "fix my laptop wifi", "write my college application essay", "what is chatgpt", "aaj ka match kaun jeeta", "koi achhi movie batao",
        "ek joke sunao", "biryani kaise banate hai", "mausam kaisa hai", "आज मौसम कैसा है?", "कोई चुटकुला सुनाओ", "क्रिकेट का स्कोर क्या है?",
        "कोई अच्छी फिल्म बताओ", "बिरयानी कैसे बनाते हैं?",
    ],
}

EVAL = {
    "paper_request": [
        "80 marks class 10 science on electricity and acids, medium level, CBSE pattern", "make a 40 mark unit test for class 9 maths polynomials",
        "I need a sample paper for class 10 social science with answer key", "generate class 10 maths paper chapters 1 to 4 hard",
        "20 marks worksheet on nationalism in india", "Please set an end-term paper for grade 9 science, 3 hrs",
        "my class has a test on friday, make one on quadratic equations, 25 marks", "want a tough paper on trigonometry for 10th",
        "Create an English grammar test for class 9 worth 30 marks", "कक्षा 10 विज्ञान का 80 अंकों का प्रश्न पत्र बनाओ",
        "class 10 maths ka paper bana do 80 marks", "history ka 40 marks wala paper chahiye nationalism pe",
        "an assessment for chapter heredity, include case based questions",
    ],
    "practice_quiz": [
        "quiz me on chapter 11 electricity", "give me 10 MCQs to practice on acids bases and salts", "test my knowledge of trigonometry",
        "ask me 5 questions on life processes", "I'd like to practise probability questions", "can we do a quick revision quiz on federalism?",
        "throw some questions at me about the french revolution", "let me check if I remember coordinate geometry",
        "mujhe electricity chapter pe quiz chahiye", "मुझे विद्युत अध्याय पर प्रश्नोत्तरी चाहिए", "sound chapter ke 10 sawal pucho",
        "Quiz time! Science chapter 2", "practise karna hai statistics",
    ],
    "doubt": [
        "why does a wire get hot when current flows through it?", "what is a neutralisation reaction",
        "explain the difference between series and parallel circuits", "find the sum of zeroes of x^2 - 5x + 6", "what is federalism",
        "explain the poem fire and ice", "how do plants make food", "Why is the sky blue?", "what happens when zinc reacts with dilute sulphuric acid",
        "प्रकाश का अपवर्तन क्या है?", "ohm ka niyam kya hai", "what did Lencho write in his letter to God?",
        "how do I calculate the equivalent resistance of 4 ohm and 12 ohm in parallel",
    ],
    "greeting_help": [
        "hi", "what can you do?", "thanks a lot!", "hello, how do I use this", "Good morning Pariksha!", "thank u", "नमस्ते",
        "who made you?", "what kind of things can I ask here", "ok bye", "hey!", "how does the paper maker work?", "dhanyavaad",
    ],
    "out_of_scope": [
        "who won the cricket match yesterday", "write me a love poem", "recommend a good movie", "what is the price of bitcoin",
        "can you order me a burger", "what's the best gaming laptop", "write a script for my youtube video", "who is the prime minister of japan",
        "koi gaana sunao", "आज कौन सी फिल्म रिलीज़ हुई?", "how to get more followers on instagram", "book train tickets to delhi",
        "tell me something funny",
    ],
}


def vary(text: str) -> str:
    """Light surface noise so the model does not key on exact casing or punctuation."""
    r = rng.random()
    if r < 0.25:
        text = text.capitalize()
    elif r < 0.3:
        text = text.upper()
    end = rng.random()
    if end < 0.2:
        text += "?"
    elif end < 0.3:
        text += "."
    elif end < 0.35:
        text += " please"
    return text


def row(text: str, label: str) -> dict:
    return {"state": text, "questions": QUESTION, "expected": {"intent": label}}


def main() -> None:
    out = HERE / "data"
    out.mkdir(exist_ok=True)
    eval_texts = {t.lower() for items in EVAL.values() for t in items}
    train = []
    per_intent = 130
    for label, templates in TEMPLATES.items():
        seen = set()
        attempts = 0
        while len([r for r in train if r["expected"]["intent"] == label]) < per_intent and attempts < 5000:
            attempts += 1
            text = vary(fill(pick(templates)))
            key = text.lower().rstrip("?.! ")
            if key in seen or key in eval_texts:
                continue
            seen.add(key)
            train.append(row(text, label))
    rng.shuffle(train)
    evaluation = [row(t, label) for label, items in EVAL.items() for t in items]
    with open(out / "train.jsonl", "w", encoding="utf-8") as f:
        for r in train:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    with open(out / "eval.jsonl", "w", encoding="utf-8") as f:
        for r in evaluation:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    counts = {}
    for r in train:
        counts[r["expected"]["intent"]] = counts.get(r["expected"]["intent"], 0) + 1
    print(f"train: {len(train)} rows {counts}")
    print(f"eval: {len(evaluation)} rows")


if __name__ == "__main__":
    main()
