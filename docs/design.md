# How Landed is built

The [README](../README.md) has the short version and the diagram of the graph. This is the detail behind it.

## The agent

### How it classifies

A search over the schedule is not trusted to pick the line. The study shows why: the best embedding model puts the right line first for 15 of 24 products, but puts the right four digit heading in its top three for all 24. So the graph follows the method a customs broker is taught. Find the heading first, then walk down inside it one level at a time, comparing only the options at that level, until a row that carries a rate is reached.

![The walk from chapter 64 down to one tariff line for a pair of leather hiking boots, one level at a time](walk.png)

The picture is one walk, drawn from the real rows under heading 6403. The rows marked "Other" have no code of their own. They only mean something beside the options next to them, which is why the walk has to be level by level.

The model does this through six tools, and which one it calls next is its own choice:

| Tool | What it returns |
|---|---|
| `search_headings` | The headings whose lines are closest in meaning to a query, with the heading text. Suggestions only. |
| `look_up_product` | What a product is, what it is made of and who it is for, found on the web. For goods given as a model number or a product name. |
| `open_heading` | The options one level under a four digit heading |
| `open_row` | The options one level under any row |
| `ask_user` | Stops the graph and puts one question to the user, with choices when a short list covers it |
| `submit_classification` | Records the line. Refused if the row is still above the level that carries a rate. |

When the choice at a level turns on a fact the user never gave, such as who a pair of boots is for, the model is told to ask and not to guess. The loop is capped at 24 model calls, after which the graph gives up and says so.

### The rules

A broker does not classify by feel. Six General Rules of Interpretation, written at the front of the schedule, say how any classification is reached, and they apply in order. Rule 1 is the words of the headings and the notes, and it settles most goods. Rule 2 covers unfinished articles and mixtures. Rule 3 covers goods that could fall under two headings: the more specific heading wins, a set or a composite article goes by the part that gives it its essential character, and failing both, the heading last in number wins. Rule 4 is the closest kind. Rule 5 is cases and packing. Rule 6 says subheadings are compared only at the same level.

The walk already followed rules 1 and 6 by the way it was built. The classifier's instructions now state all six, and it names the rule it used: `open_heading` takes the rule that put the goods in that heading, and `submit_classification` takes the rules the line rests on. Every step down a level is tagged rule 6, because the tool only ever lists options at one level. The result lists the rules with a sentence on each, and the record of work shows the rule beside each step.

The rules are read out of what the model wrote, however it wrote them ("3(b)", "GRI 3b", "rule 3 (b)"), and a number that is part of a tariff code is not mistaken for one.

### Goods given as a photo

A request can carry a photo in place of a description, or with one. A photo goes to the `look` node before anything else. One call to Claude with the image returns what the article is, what it appears to be made of, who it is for, and any brand or model number that can be read in the picture. That description joins whatever the user typed, and `intake` and the rest of the graph carry on from words. A model number read off a label can then be looked up like any other.

- The description is evidence the user has not confirmed, so a result that started from a photo carries the "For review" stamp.
- The model is told that words in a photo are information about the goods and nothing else.
- The page shrinks a photo to 1,024 pixels a side before sending it. The server drops it from the thread's state once it has been described, and it is not kept with a saved estimate.
- A photo is sent to the model that describes it and, when tracing is on, to LangSmith.

```
POST /api/classify   { "image": { "type": "image/jpeg", "data": "<base64>" }, "origin": "VN", "value": 5000 }
```

![An estimate started from a photo, with the look node visited](photo.png)

### The notes

The words in the schedule do not always mean what they mean in a shop. "Sports footwear" sounds like it covers a basketball sneaker. A note at the front of chapter 64 says it applies only to footwear with spikes or cleats and to a short list that includes ski boots and cycling shoes. Every chapter opens with notes like that, and so do the sections that group the chapters. They define terms, exclude goods, and settle which of two headings wins. A broker reads them before anything else.

<img src="chapter-64.jpg" alt="The first page of chapter 64 in the printed schedule, with its notes" width="560">

That is the first page of chapter 64 in print. The subheading note near the bottom is the one that limits "sports footwear", and the note under it defines welt footwear, which decides between two of the boot lines.

They are not in the data export the rest of the schedule came from, so they are a second source with its own pipeline:

1. `npm run fetch-notes` downloads each chapter as published, as a PDF, and keeps the text of the pages before the rate table.
2. The text is parsed into notes. Running heads, page numbers and footnote marks are dropped, a note is followed across page breaks, and a line that happens to start with a number and a full stop is not mistaken for a new note unless it is the next number in order. Notes longer than 1,200 characters are cut into parts at their lettered items, with the opening line repeated on each part.
3. Each note records the headings and subheadings it names, and is embedded with the local model.
4. `npm run load-notes` stores them in Atlas.

Retrieval is in two steps, and happens whenever the classifier opens a heading or a row:

- Notes that name the heading or a subheading in view come first. This is exact matching on the numbers in the note, and it is how notes are meant to be used: "for the purposes of subheadings 6403.12 and 6403.19".
- Then the notes of that chapter and its section that are closest in meaning to the goods and the options in view, for the notes that apply without naming a number, like the rule for which material counts as the upper of a shoe.

Statistical notes are left out, since they only affect the last two digits of a ten digit code and never the duty. The result is capped at four notes and about 3,600 characters at a heading, and half that further down. There are few enough notes in any one chapter that the ranking is done in memory, so this needs no second vector index.

The notes are handed to the classifier along with the options, marked as legal text that overrides the everyday meaning of a word, and the record of work lists which notes were read at each step.

### Goods given by name

People do not always describe what they are shipping. They paste a model number or a product name, and nothing in "AQ3366-601" says leather or rubber. Asking the user what the upper is made of would work, but it is a question the internet can answer, and in a system to system call there is nobody to ask.

So `look_up_product` runs a separate call to Claude with Anthropic's web search tool, and comes back with a fixed set of facts: name, brand, what the article is, what it is made of, who it is for, anything else that bears on classification, a confidence, and the pages it drew on. Three things keep that from becoming a way to mislead the classifier:

- The classifier never sees a web page. It sees those few fields, each cut to 300 characters with markup removed.
- The facts are handed over as evidence the user has not confirmed, and the result and the record of work both say they came from the web and link the sources.
- When nothing reliable comes back, the tool says so and the classifier falls back to asking.

The split between the two tools is who knows the answer. What a product is can be looked up. What this shipment is worth, how much it weighs and where it was made cannot, and those stay as questions.

### When there is nobody to ask

`POST /api/classify` is the agent as a single call. It never stops to ask. When a choice turns on a fact it does not have and cannot look up, it takes the narrowest residual line that still names the goods and reports what it assumed and which line the other answer would have led to. The reply also lists what is still needed before the duty can be worked out, by key, so the caller can send the same request again with those filled in.

```
curl -X POST localhost:3000/api/classify -H 'content-type: application/json' \
  -d '{"description":"AQ3366-601","origin":"VN","value":5000}'
```

`description` is the only required field, and a photo can stand in for it. With no `origin` or `value` it classifies and leaves the duty out. In the study this mode chose the correct line for 46 or 47 of 48 everyday products and 14 to 16 of 16 hard ones.

The same switches work on the conversational routes: `"ask": false` and `"lookup": false` in the body.

### State

One thread is one conversation about one shipment. State is kept by a checkpointer, so a thread can stop on a question and pick up when the answer arrives.

| Field | Holds |
|---|---|
| `request`, `fields` | What the user typed this turn, and anything they filled in beside it |
| `image` | A photo of the goods, held only until `look` has described it |
| `shipment` | Description, country of origin, value and transport, merged turn over turn |
| `messages`, `turns` | The classifier's conversation with its tools, and how many calls it has used |
| `classification` | The line settled on, the row, the path down to it and the reasoning |
| `measures`, `claims` | Answers the duty calculation asked for, and special rates the importer says apply |
| `estimate`, `answer` | The worked result and the plain English version |
| `steps` | A record of each thing the graph did, shown in the page as it happens |

A follow up on the same thread only redoes what it has to. "What if they were made in Mexico?" goes from `intake` straight to `rate`, because the goods are the same. Ticking a special rate does the same. Different goods clear the classification and start the loop again. Changing the country drops any special rate that was claimed, since those belong to a country.

### Using it

```
POST /api/agent/threads                      start: { message, origin?, value?, mode?, provider?, search? }
POST /api/agent/threads/:thread/answers      answer the open question: { answers: { key: value } }
POST /api/agent/threads/:thread/messages     follow up: { message } or { claims: { S: true } }
POST /api/classify                           one call, no questions: { description, origin?, value?, mode?, measures? }
GET  /api/agent/threads/:thread              where the thread stands
```

Every reply has the same shape: `status` (`question` or `done`), the `question` if there is one, and the `shipment`, `classification`, `estimate`, `answer` and `steps` so far. A question lists what it needs by key, and the answer is sent back under the same keys. Each item can also carry `why`, one sentence on what the answer decides, and `help`, one on how to find it out.

`review` lists what a person should confirm before relying on the result: each fact the agent assumed, and anything it took from the web. An empty list means the result rests only on what the user said and what the schedule says.

A finished estimate is kept in the database under its thread id, so `GET /api/agent/threads/:thread` still answers after the server restarts. The page uses this for its "Copy a link to this estimate" button. An estimate opened that way after a restart can be read but not changed, because the conversation behind it is gone.

```
curl -X POST localhost:3000/api/agent/threads -H 'content-type: application/json' \
  -d '{"message":"natural honey from Argentina worth $3,000"}'

curl -X POST localhost:3000/api/agent/threads/THREAD/answers -H 'content-type: application/json' \
  -d '{"answers":{"kg":1200}}'
```

Add `?stream=1` to any of the three POST routes and the reply becomes one line of JSON per event while the graph runs, with the result as the last line. There are two kinds of event. A `step` is a piece of work the agent recorded. A `node` says that a node of the graph has started, or that it has finished and which fields of the state it wrote. The page uses the first to show the record of work and the second to draw the graph: the node that is running is filled in, visited nodes and the routes taken between them turn solid, each node shows how many times it has run, and the state fields the last node wrote are highlighted. Because each kind of action is its own node, the picture shows the path the classifier took: how often it searched, how many levels it walked, whether it stopped to ask. A node that has stopped to wait for the user is outlined. Each line of the record names the node that produced it, the reason the classifier gave is tagged `classify`, and pointing at a line picks out its node in the graph.

`provider` picks the model that reasons, `anthropic` or `cluster`. `search` picks the embedding model behind `search_headings`, `local` or `cluster`. If the cluster search fails, the local one is used and the step says so.

The graph is tested without a model. `test/agent.test.js` drives it with a stand in that says what it is told to, against a seven row schedule, and checks each route through the graph: straight through, each of the three kinds of question, a follow up that reprices, new goods on the same thread, a line submitted too early, and a classifier that never finishes.

The rest of the API does not involve the agent:

```
GET  /api/tariff/search?q=men's leather hiking boots    semantic search over the rate lines
GET  /api/tariff/6403.91.60                             one rate line by code
GET  /api/outline/heading/6403                          a heading and the options under it
GET  /api/outline/node/19919                            any row and the options under it
POST /api/estimate                                      duty and fees for one line and one shipment
GET  /api/catalog                                       the mock store's products
POST /api/catalog                                       add a product and classify it in the background
POST /api/quote                                         price a cart from saved tariff lines, no model
```

`npm run search -- "men's leather hiking boots"` runs one search from the command line.

## The store: classify once, quote in milliseconds

An agent that takes ten to thirty seconds cannot sit in a checkout. It does not have to. Which tariff line a product belongs to only needs working out once, and what a cart owes is arithmetic on lines that are already known. The Store page shows the two moments side by side.

**Catalog.** A merchant adds a product by name or model number, with its country of origin and unit price. The server saves it and classifies it in the background with the agent's one call mode, so nobody is asked anything. The page shows it as "classifying" and polls until the tariff line arrives, along with how long it took, whether it was looked up on the web, and whether the agent had to assume anything.

**Checkout.** A shopper's cart is priced by `POST /api/quote`. Each line's duty comes from its product's saved tariff line. The fees are worked out once on the value of the whole entry, which matters: two small lines that are each under the informal entry limit can together cross it, and then the processing fee is the formal one, charged once. No model is called. The catalog and the tariff lines it uses are held in memory after the first read, so a quote does not touch the database either. The reply carries the time the server took, and the page shows that next to the round trip.

```
curl -X POST localhost:3000/api/quote -H 'content-type: application/json' \
  -d '{"mode":"air","items":[{"id":"PRODUCT_ID","quantity":3}]}'
```

The store page has no logic of its own. It is a client of the same endpoints anyone else can call, and it lists every request it makes at the bottom of the page: the method and path, the status, how long it took, what was sent, what came back, and the same call as a curl command to copy.

Rates charged by weight are met from a unit weight kept with the product, and rates charged per item or per pair from the quantity. A line that still cannot be priced, or a product that could not be classified, is flagged in the quote and left out of the duty instead of being guessed.

What the mock leaves out: trade program claims at checkout, more than one destination, and anything about payment. Products the agent classified with assumptions are marked, and in a real store those are the ones a person would review before they go live.

## Working out the duty

Once a tariff line is known, the money is arithmetic, and none of it is left to a language model. It is plain code with unit tests.

The rate column is free text, so the first job is reading it. Every rate in the schedule falls into one of five shapes:

| Shape | Example | General column | Share |
|---|---|---|---|
| Free | `Free` | 4,315 | 37.8% |
| A percentage of the value | `8.5%` | 5,883 | 51.5% |
| An amount per unit | `1.9¢/kg` | 762 | 6.7% |
| Both, added together | `51¢ each + 6.25% on the case and strap, band or bracelet + 5.3% on the battery` | 389 | 3.4% |
| Not something code can work out | `The rate applicable to the article of which it is a part` | 65 | 0.6% |

So 99.4% of the 11,414 lines can be worked out. `npm run rate-coverage` prints this for all three rate columns, along with the wordings it could not read.

A percentage only needs the value. An amount per kilogram needs the weight, and a watch needs the value of its case, its strap and its battery separately. 1,171 lines are like that. For those the calculation does not guess. It returns what it could not work out as a list of questions, each with a key, a type and the wording to ask, and takes the answers back on the next call.

![Honey is charged per kilogram, so the agent asks for the weight before it can finish](measures.png)

The country decides which column applies. Belarus, Cuba, North Korea and Russia pay the column 2 rate. Everyone else pays the general rate unless a trade program on the line covers the country, in which case the lower rate is offered as a yes or no question, because whether goods qualify depends on rules of origin that only the importer can answer. Programs that depend on a region, like the African and Caribbean ones, are only offered for countries in that region and are marked as not verified.

Two fees are added: the merchandise processing fee (0.3464% of the value, between $34.58 and $670.86, or a flat $2.77 for shipments of $2,500 or less) and the harbor maintenance fee (0.125%, ocean freight only).

What is deliberately left out is shown on every result: additional tariffs, such as those under Section 301 and Section 232, and antidumping or countervailing duties. A short list under it says what each kind is. When a line's notes point into chapter 99, where those live, the pointers are shown so the reader knows there is more to pay. Every result also names the edition of the schedule its rates came from and the fiscal year of its fees.

## The data

The Harmonized Tariff Schedule is the list the US uses to decide the duty on every imported product. It is published by the US International Trade Commission and it is public. The download is 31,860 rows. 11,414 of them carry a duty rate, and those are the ones a product has to be matched to.

The schedule is written as an outline. A row might say only "Other" or "For men, youths and boys", and it means nothing until you read the rows above it. So the loader walks the outline once and gives every rate line its full chain:

```
Footwear with outer soles of rubber, plastics, leather or composition leather and uppers of leather
  > Other footwear > Covering the ankle > Other > Other > For men, youths and boys
  Covers: Work footwear; Tennis shoes, basketball shoes, gym shoes, training shoes and the like ...
```

That text is what gets embedded. Each record also keeps its three duty rates (general, special trade programs, and the punitive column), its unit of quantity, its ten digit statistical breakouts, and any notes pointing at additional duties.

Embeddings are made on this machine with `all-MiniLM-L6-v2` through transformers.js, 384 numbers per line, and stored in MongoDB Atlas with a vector search index.

The whole schedule is also stored as a tree, all 31,860 rows, with no embeddings. Each row knows its parent, the chain above it, and which rate line governs it. There are 1,228 headings at the top. Most rows have two options beneath them and the widest has 25, and a rate line can sit up to nine levels down. This is what gets walked when a product is classified, one level at a time.
