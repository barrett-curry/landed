# Landed

Landed works out what it costs to bring a product into the United States. You describe the product, paste a model number or add a photo, and it finds the tariff line the product falls under, calculates the duty and fees, and shows every step it took to get there.

<img src="docs/binders.jpg" alt="The US tariff schedule printed out: two thick binders on the floor, with a TV remote beside them for scale" width="720">

That is the US tariff schedule, printed: two binders and 4,342 pages. Every product that enters the country has to be matched to one line in it, and the line sets the duty. Landed is an agent that finds the line.

It does not search for the line. It picks a heading, then walks down inside it one level at a time, comparing only the options at that level, the way a customs broker is trained to. This is one walk, for a pair of leather hiking boots:

![The walk from chapter 64 down to one tariff line for a pair of leather hiking boots, one level at a time](docs/walk.png)

Heading 6403 holds 170 rows and 30 tariff lines, and the agent never looks at all of them. Below the heading it compared 13 options.

On the page, a finished estimate looks like this:

![A finished estimate, with the graph and the record of work](docs/estimate.png)

I built it as the final project for SD6400 at Utah Tech, while studying for the US customs broker license exam in April 2027. Everything it knows comes from public data: the US International Trade Commission's tariff schedule and the notes published with it.

## What it does

- **Classifies the way a customs broker does.** It does not trust a search to pick the tariff line. It uses search to find a heading, then walks down the schedule one level at a time, reading the legal notes for the chapter on the way.
- **Asks when it has to.** If the choice depends on a fact you did not give, such as who a pair of boots is for, it stops and asks. If you do not know, it takes the schedule's default and tells you what it assumed.
- **Looks products up.** Given a model number such as `AQ3366-601`, it searches the web to find out what the product is and lists its sources.
- **Reads a photo.** Given a picture of the product, it describes what the picture shows and classifies from that.
- **Names its rules.** Each choice is tied to the General Rule of Interpretation it rests on, the rules a customs broker is trained to apply.
- **Calculates duty in plain code.** The rate, the fees and the total are arithmetic with unit tests. No model touches the numbers.
- **Shows its work.** The page draws the agent's graph and lights each node as it runs, beside a line by line record of what it did and why.
- **Works without a conversation.** One API call classifies a product with nobody to ask, and a mock store shows how a checkout would quote duty in about a millisecond from tariff lines saved earlier.

| | |
|---|---|
| ![The agent asking for the country and the value](docs/question.png) | ![An estimate started from a photo](docs/photo.png) |
| It stops to ask when a fact is missing, and says why it is asking. | Given a photo, it describes the product first. |

## How well it works

The same 64 products were classified four ways. The numbers are how many got the correct tariff line, using Claude Haiku 5.5 and a search model that runs on a laptop.

| Method | 48 everyday products | 16 hard products |
|---|---|---|
| The top search result | 21 | 3 |
| The model alone, asked for the code | 33 | 8 |
| The model choosing from the top 20 search results | 46 | 11 |
| Landed, with nobody answering its questions, three runs | 47, 47, 47 | 14, 14, 16 |

The model alone names the right four digit heading for all 48 everyday products, and then gives a code that does not exist in the schedule for 9 of them. Showing it 20 search results fixes most of that. On everyday products that single call does about as well as the agent, in about a second instead of thirteen.

The agent earns its extra calls on the hard products. There the right line was among the 20 search results for only 9 of 16, so it has to be found by walking the schedule. The agent also leaves something a person can check: the path it took, the notes it read and what it assumed.

These figures were measured before the rules of interpretation were added to the agent's instructions. One rerun afterwards gave 46 and 14, which is no clear change.

The full study is in [REPORT.md](REPORT.md): five embedding models, two reasoning models, what the chapter notes and the web lookup are each worth, which products fail and why, and what a classification costs. The same report, with the data behind it, is published at [hts-classification-benchmark](https://github.com/barrett-curry/hts-classification-benchmark).

## The agent

The agent is a LangGraph graph with twelve nodes. Four of them call a model. The rest are plain code.

```mermaid
flowchart TD
  S([start]) -->|a photo came with it| look
  S([start]) --> intake
  look --> intake
  intake -->|product, country or value missing| ask_shipment
  intake -->|new goods| classify
  intake -->|same goods as before| rate
  ask_shipment -->|still missing| ask_shipment
  ask_shipment --> classify
  classify -->|search_headings| search
  classify -->|look_up_product| look_up
  classify -->|open_heading, open_row| walk
  classify -->|ask_user| ask_user
  classify -->|submit_classification| settle
  classify -->|out of turns| explain
  search --> classify
  look_up --> classify
  walk --> classify
  ask_user --> classify
  settle -->|row is not a tariff line| classify
  settle -->|line recorded| rate
  rate -->|rate needs a weight or a count| ask_measures
  ask_measures --> rate
  rate --> explain
  explain --> E([end])
```

| Node | What it does | Model |
|---|---|---|
| `look` | Describes the goods in a photo, so the rest of the graph can work from words | yes, with the image |
| `intake` | Reads the message into product, country, value and transport, and decides whether the goods changed | yes, structured output |
| `ask_shipment` | Stops and asks for whichever of those is missing | no |
| `classify` | One call to the model, which picks the next tool | yes, tool calling |
| `search` | Searches the schedule for headings | no |
| `look_up` | Identifies a product on the web | no, but the lookup itself calls one |
| `walk` | Opens a heading or a row and lists the options under it, with the notes that apply | no |
| `ask_user` | Stops and puts the classifier's question to the user | no |
| `settle` | Records the tariff line the classifier submitted, or refuses it | no |
| `rate` | Looks up the line and works out duty and fees | no |
| `ask_measures` | Stops and asks for the weight, count or part values the rate depends on | no |
| `explain` | Writes the result up in a few sentences, using only the numbers it is handed | yes |

There are four places the graph decides where to go:

- **At the start.** A request that came with a photo goes to `look` first. Any other goes straight to `intake`.
- **After `intake` and `ask_shipment`.** If the product, country or value is missing, ask for it. If the goods are the same as before, go straight to `rate`. Otherwise classify.
- **After `classify` and after each of the five actions.** One function, `dispatch`, handles all six. If the classifier's last reply has a tool call that has not been answered, go to the node for that tool. If none is waiting and a line has been recorded, go to `rate`. If the classifier has used its 24 turns, stop. Otherwise call the classifier again.
- **After `rate`.** If the rate needs a weight or a count, ask for it. Otherwise explain.

The loop in the middle is the classifier choosing a tool and the graph sending that choice to the node that carries it out. If the model asks for two things in one reply, `dispatch` sends them to their nodes one after the other before the classifier runs again.

### How it classifies, in short

Search is not trusted to pick the line. In testing, the best embedding model put the right line first for 15 of 24 products, but it put the right four digit heading in its top three for all 24. So the agent does what a customs broker does. It finds the heading, then walks down inside it one level at a time, reading the chapter's legal notes on the way and naming the rule of interpretation each choice rests on.

When a choice turns on a fact nobody gave, it asks. When the goods are only a model number, it looks them up on the web and lists its sources. When they are a photo, it describes the photo first and works from that.

[How Landed is built](docs/design.md) covers each of these in detail: the six tools, the rules, the notes pipeline, the web lookup, photos, the state and the API.

## The store

An agent that takes ten to thirty seconds cannot sit in a checkout, and it does not have to. A product's tariff line is worked out once, when the product is added to a catalog. After that, what a cart owes is arithmetic on saved lines. A quote takes about a millisecond on the server and calls no model.

<img src="docs/store.png" alt="The store page: the merchant's catalog on the left, the shopper's checkout on the right" width="720">

The catalog on the left is where the agent runs, once per product. The checkout on the right is priced from the saved tariff lines, and the page lists every API call it makes underneath.

## The duty math

The arithmetic is plain code with unit tests. It reads the rate as the schedule writes it, which can be a percentage, an amount per kilogram, or both, and it can work out the duty for 99.4% of the 11,414 lines. It adds the customs fees and offers a trade agreement's lower rate when the country has one.

When a rate needs more than the value, the calculation does not guess. Honey is charged per kilogram, so the agent stops and asks for the weight:

<img src="docs/measures.png" alt="The agent asking how many kilograms of honey are in the shipment, and saying why" width="720">

It stops at the base duty. Additional tariffs, such as those under Section 301 and Section 232, are named on every result and are not calculated.

## The API

The page is a client of the same endpoints anyone else can call.

```
POST /api/classify                           one call, no questions: a description, a photo, or both
POST /api/agent/threads                      start a conversation
POST /api/agent/threads/:thread/answers      answer the question it stopped on
POST /api/agent/threads/:thread/messages     follow up, such as "what if they were made in Mexico?"
GET  /api/agent/threads/:thread              where a conversation stands
POST /api/estimate                           duty and fees for a tariff line you already know
POST /api/quote                              price a cart from saved tariff lines
```

```
curl -X POST localhost:3000/api/classify -H 'content-type: application/json' \
  -d '{"description":"AQ3366-601","origin":"VN","value":5000}'
```

Add `?stream=1` to an agent endpoint and the reply arrives as one line of JSON per step while the graph runs. `postman/Landed.postman_collection.json` has a request for every endpoint.

## Run it

You need Node 20.12 or newer, a MongoDB Atlas cluster (the free tier is enough) and an Anthropic API key.

```
npm install
cp .env.example .env
```

Fill in `.env`, then load the data. This is a one time job:

```
npm run fetch-tariff     # the schedule from USITC into data/hts.json, about a minute
npm run load-tariff      # build the rate lines, embed them, load them into Atlas
npm run load-outline     # the whole schedule as a tree, for walking level by level
npm run fetch-notes      # the section and chapter notes, from the published chapters
npm run load-notes       # parse the notes, embed them, load them into Atlas
npm run create-index     # the vector search index, waits until it is ready
```

Then start the server and open http://localhost:3000.

```
npm run dev              # restarts whenever a file changes
npm test                 # the unit tests, which need no network
```

To load a second copy embedded by another model, fill in the `CLUSTER_` settings in `.env` and run `npm run load-tariff -- cluster` and `npm run create-index -- cluster`.

## Where things are

```
server.js            the API and the static site
client/              the site: estimate, store, search, browse, calculator, report
lib/agent/           the graph: state, nodes, tools, prompts
lib/                 search, the schedule tree, chapter notes, web lookup, duty math, the store
scripts/             loading the data, the evaluations and the study
eval/                product sets and every result file
test/                unit tests, including the graph driven by a scripted model
postman/             a collection covering every endpoint
docs/design.md       how each part is built, in detail
REPORT.md            the study
```

The graph can be read in three files: `lib/agent/state.js` for what it remembers, `lib/agent/graph.js` for how the nodes connect, and `lib/agent/nodes.js` for what each one does.

A run can also be followed in LangSmith when `LANGSMITH_TRACING` is set. Each node appears as a step, with the prompt, the reply and the token count of every model call.

![One conversation in LangSmith, with each turn opened to its nodes](docs/langsmith.gif)

Every question pauses the graph, and the answer starts a new trace that picks up where it stopped. LangSmith groups those traces into one thread, so the honey estimate above is two turns: classifying the honey, and working out the duty once the weight is known. LangSmith shows each pause as a `GraphInterrupt` in red. That is how LangGraph stops to wait for an answer, and it is not a failure.

## More

- [How Landed is built](docs/design.md): the agent's tools, rules, notes, lookup and state, the store, the duty math and the data.
- [The study](REPORT.md): five experiments on what search, the agent and each added source are worth.
- [hts-classification-benchmark](https://github.com/barrett-curry/hts-classification-benchmark): the study with its product sets and result files.
