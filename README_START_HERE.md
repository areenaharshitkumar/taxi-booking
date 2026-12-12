# 🚖 Taxi SaaS — Shuruaat Kaise Karein (Beginner Guide)

Ye kit aapko Claude Code ke saath poora project **step-by-step** banane ke liye ready karta hai.

## Is kit mein kya hai
| File | Kaam |
|---|---|
| `CLAUDE.md` | Claude Code ki "yaaddasht" — rules, tech stack, kaam karne ka tareeka. Har session mein khud padhta hai. |
| `docs/PROJECT_MASTER_INSTRUCTION.md` | Aapka original master instruction (project ki bible). |
| `docs/BUSINESS_QUESTIONS.md` | Business ke sawal jo aapko decide karne hain. |
| `docs/PROGRESS.md` | Kahan tak kaam hua uska tracker. |
| `PHASE_PROMPTS.md` | Har phase ke liye copy-paste prompts. |

## Step 1 — Computer par tools install karo (ek baar)
1. **VS Code** (code editor) — code.visualstudio.com
2. **Node.js (LTS version)** — nodejs.org
3. **Git** — git-scm.com
4. **Database aur baaki local services — Docker NAHI chahiye.** Is laptop par Docker nahi chalta (hardware virtualization band hai). Isliye ye teeno Windows par seedha (native) chalte hain:
   - **PostgreSQL** (database)
   - **Memurai Developer / Redis** (background jobs ki queue)
   - **Mailpit** (nakli email inbox, testing ke liye)

   Exact steps (admin ke saath aur bina admin ke, dono): `docs/LOCAL_SETUP_WINDOWS.md`. Claude har install se pehle poochega.
5. **GitHub account** banao — github.com (code backup ke liye)
6. **Claude Code** — install ka latest tareeka yahan dekho: https://docs.claude.com/en/docs/claude-code/overview
   (Windows par docs mein bataya hua recommended tareeka follow karo.) Claude Code ke liye aapka Claude paid plan ya API account chahiye hoga.

Atak jao to Claude.ai chat mein poochho: "Mujhe <tool> install karna hai, Windows/Mac par step by step batao."

## Step 2 — Project folder kholo
Git repository pehle se bani hui hai: **`taxi-saas-kit` folder hi repository ka root hai** (`git init` dobara mat chalao).
1. VS Code mein `taxi-saas-kit` folder kholo (File → Open Folder). Parent folder nahi — `taxi-saas-kit` hi.
2. VS Code ka terminal kholo (Terminal → New Terminal).
3. Terminal mein `claude` likho aur Enter dabao. Claude Code isi folder se shuru hoga aur `CLAUDE.md` apne aap padhega.
4. App chalane ke steps: `README.md` (Phase 2 ke baad).

## Step 3 — Phase 1 shuru karo
1. `docs/BUSINESS_QUESTIONS.md` pehle ek baar padh lo (jahan pata nahi, koi baat nahi).
2. `PHASE_PROMPTS.md` kholo → "Har session ki shuruaat" wala prompt paste karo.
3. Phir **PHASE 1** wala prompt paste karo.
4. Claude sawal poochega, documents banayega. Aap padho, sawal poocho.
5. Khush ho to likho: `PHASE 1 APPROVED`.

## Step 4 — Phir ek ek phase aage
Har phase ke liye: **session start prompt → phase prompt → check karo → session end prompt → "PHASE X APPROVED"**.
Har phase ke baad `/clear` likhkar naya session shuru karo (taki Claude confuse na ho) — CLAUDE.md aur PROGRESS.md se wo sab yaad kar lega.

## Sunehri niyam ⚠️
- **Ek time par ek phase.** Aage mat bhaago.
- **Jab tak samajh na aaye, approve mat karo.** "Simple Hinglish mein samjhao" bolna bilkul theek hai.
- **Paid services abhi nahi:** Google Maps, Razorpay, SMS, DigitalOcean — ye sab product ready hone ke baad ON karenge. Tab tak app mein inke option **"Coming soon"** dikhenge. **Email notification abhi asli banegi** (testing ke liye local inbox se).
- Abhi bina kisi paid account ke poora software bann sakta hai: distance manual/route table se, payment manual entry se.
- **Passwords / API keys kabhi chat ya GitHub par mat daalo.** Ye `.env` file mein jaate hain jo GitHub par nahi jaati.
- **Real customers ko tab dikhao jab Phase 13 (security audit) pura ho jaye.**
- **GST/legal** — CA se zaroor milo; software sirf configuration deta hai.
- Har phase ke baad code GitHub par push karwao (Claude se bolo: "Help me create a GitHub repo and push safely").

## Realistic expectation
Ye bada project hai (15 phases). Har phase mein kai sessions lag sakte hain — ye normal hai. Pehle Phase 1–4 par dhyan do; yahi neev hai.

## Pehla prompt (agar sab confuse lage, sirf ye paste karo)
```
Read CLAUDE.md, docs/PROJECT_MASTER_INSTRUCTION.md and docs/PROGRESS.md. I am a complete beginner. Guide me step by step in simple Hinglish, starting with Phase 1. Do not write code yet.
```
