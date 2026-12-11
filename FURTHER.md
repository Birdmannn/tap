# Further product directions

Discussion recorded 10 December 2026. We chose to start Tap. These alternatives are hypotheses, not validated demand, claims of originality, or prize predictions.

## Hackathon context

Show Me the Use Case: Fiber Network Product Hackathon. Deadline in the supplied brief: 18 December, 23:59 UTC. Judges assess completeness, experience, Fiber/CKB relevance, technical soundness, friendliness, market viability, documentation, usefulness, and further development. No weighting was supplied.

Build a real user-facing flow, show actual Fiber-connected behavior, and disclose all simulations. Run the Fiber service needed by the project; the brief promises no shared public LSP. Hosted interface, video, technical explanation, market research, acquisition plan, and judge-accessible code are required. Only new projects are eligible.

## Ranked alternatives

Ranking reflects the discussion's estimate of a convincing submission within the remaining time, not an objective score.

| Rank | Product | Audience and benefit | Fiber role | Principal risk |
| --- | --- | --- | --- | --- |
| 1 | Pay-as-you-go transcription | Journalists/researchers purchase processing in chunks without a subscription | Repeated payments unlock processing | Quality, differentiation, and payment/delivery failure handling |
| 2 | Creator revenue splits | Podcast/newsletter collaborators distribute sales under agreed percentages | Small incoming payments trigger multiple payouts | Splits are not automatically atomic; partial failures and custody |
| 3 | Product-testing rewards | Indie teams pay invited testers for approved feedback | Many small rewards | Fraud, subjective approval, and recruiting both sides |
| 4 | Tap | Freelancers budget contract earnings as a regular salary | Frequent allowance delivery | Enforcing the treasury commitment without bypasses |
| 5 | Rent-to-own books | Independent authors sell temporary access counting toward ownership | Small access payments up to a purchase cap | Copying, licensing, and unfair reading-time billing |
| 6 | Pay-per-build workspace | Occasional developers buy completed builds/test runs | Usage-based charges | Safe execution of untrusted code |
| 7 | Community sponsorship streams | Supporters fund a creator over a chosen period | Repeated support payments | Differentiation from one-time support |
| 8 | Paid debugging sessions | Developers bill existing clients during live help | Payments follow session time | A timer cannot prove work or useful advice |
| 9 | Metered Wi-Fi | Venues sell bounded internet sessions | Incremental access payments | Router integration and wallet onboarding |
| 10 | Streamed lending interest | Lenders receive borrower-funded interest progressively | Frequent interest distribution | Defaults, collateral, liquidity, and genuine yield source |

## Streamed lending clarification

Fiber transfers money; it does not generate yield. A growing display is neither earned interest nor proof of payment. Lending needs a real source of interest and a credible treatment of default and principal. Borrower rewards require a separately funded source. The lending system is substantially larger than its payout component.

## Decision: start Tap

Promise: turn irregular contract earnings into a predictable salary. Users choose delivery frequency, potentially per second. Frequency must not increase the salary rate or unlock future earnings.

The intended commitment disallows arbitrary early withdrawals. Algorithm-approved advances from the user's own treasury and raises remain future scope. An advance is early salary access, not external credit; interest returning to the same treasury is a budgeting penalty, not newly generated income. Both policies must be evaluated together against remaining runway.

CKB is the proposed enforcement layer; Fiber is the delivery rail. Neither a UI rule nor funding an ordinary Fiber channel proves that a treasury lock remains enforceable. Contract/channel composition, keys, channel closure destinations, liveness, and recovery require explicit design and verification.

Initial implementation: local salary-planning and payout simulation, explicitly labeled. Next milestones: real testnet Fiber payments; durable scheduler with reconciliation and failure handling; independently verified CKB treasury enforcement. Do not claim permanent locking, real payments, or stablecoin readiness before implementation and testing.

Validation: ask freelancers about current budgeting behavior and willingness to accept withdrawal restrictions; seek actual trial commitments. For alternatives, validate the audience and acquisition route before expanding scope.

## References

- Fiber capabilities and existing demos: https://www.fiber.world/docs
- Liquidity constraints: https://www.fiber.world/docs/concept/liquidity/overview
- CKB scripts: https://docs.nervos.org/docs/tech-explanation/script

At review time Fiber documentation recommends stablecoin experiments on testnet. Confirm current asset support before integration.

## Implementation update — real wallet connection

The user later requested removing demos and implementing JoyID. The interface now connects through the actual JoyID SDK (mainnet by default) and no longer exposes simulated funds or payout controls. Treasury creation/funding and Fiber payouts remain unavailable pending real implementation. README describes the current runtime; earlier simulation milestones above are historical.


## Treasury setup decision

The user authorized implementing treasury setup while explicitly deferring salary-commitment enforcement. The required enforcement work is recorded in `TREASURY.md` and must be revisited before enabling the commitment, automatic allowances, Fiber payouts or mainnet treasury creation. Current owner-controlled testnet setup uses a unique TYPE_ID state and the shared OutputTypeProxyLock to derive a separate address per treasury. The state identity is preserved by fund-return transactions and is the basis of the proposed future enforcement migration. Current setup does not enforce a salary schedule.


Lifetime policy: the user requested a dedicated creation page opened by Commence on an empty wallet, addresses only after creation, read-only created treasuries, and a destruction lifetime configurable as Never or a future date. Version-2 plans record that choice. Enforcing immutable lifetime/edit/destruction limits against externally composed transactions remains part of the deferred policy-lock work in TREASURY.md. The UI exposes no return/edit/destruction actions on a created treasury.
