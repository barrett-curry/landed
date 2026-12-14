# Classifying products under the US tariff schedule: what search, an agent and each added source are worth

Barrett Curry. December 2026.

## Summary

Every product imported into the United States has to be assigned one of about 11,400 tariff lines, and the line sets the duty. This report measures how well software can pick that line from a short product description, using only public data.

Five findings:

1. **Search alone is not enough.** The best of five embedding models put the correct tariff line first for 15 of 24 everyday products. The smallest put it first for 12.
2. **An agent that walks the schedule gets most products right.** Reading the schedule one level at a time, the way a customs broker does, the agent chose the correct line for 46 or 47 of 48 everyday products in every one of twelve runs, with nobody answering its questions.
3. **On everyday products, a much simpler method does as well.** One model call choosing from the top 20 search results was right for 46 of 48 with both reasoning models, in one or two seconds where the agent takes 9 to 13. The model with nothing to read was right for 30 to 33 and often gave codes that do not exist.
4. **Once the agent is on top, the embedding model stops mattering.** A model with 4,096 numbers per vector beat a 384 number model clearly on search. Under the agent, the two gave the same accuracy. The small model runs on a laptop and needs a tenth of the storage.
5. **Hard products are where the agent, the reasoning model and the extra sources matter.** On 16 products chosen to be difficult, the single call was right 9 to 11 times and the agent 12 to 16. The stronger reasoning model was right 14 to 16 times and the weaker one 12 to 14. Chapter notes and a web lookup each fixed specific products that failed without them.

The agent costs about a third of a cent and 13 seconds per product. That is too slow for a checkout and cheap enough to run once for every product in a catalog.

## The task

The Harmonized Tariff Schedule of the United States is a tree. Ninety-seven chapters divide into about 1,200 four digit headings, and each heading divides, up to nine levels deep, until it reaches a line that carries a duty rate. There are 11,414 of those lines.

Picking the line is hard for three reasons. The words are not the words people use: a phone charger is a "lithium-ion battery", and a sneaker may or may not be "sports footwear". Many lines say only "Other", and what that means depends on the lines beside it. And the chapters open with legal notes that redefine terms, so the plain meaning of a line can be wrong.

A licensed customs broker does not search for the line. The broker chooses a heading, then moves down inside it one level at a time, comparing only the options at that level, and reads the chapter notes on the way.

## What was tested

Five ways of choosing a line, each adding to the one before:

| Step | What it adds |
|---|---|
| Search | Embed every tariff line and return the nearest ones to the product description |
| Agent | A language model uses search to suggest headings, then opens a heading and walks down it level by level until it reaches a line |
| Notes | When the agent opens a heading, it is given the section and chapter notes that apply |
| Lookup | When the product is only a model number or a product name, the agent looks it up on the web |
| Asking | When a choice depends on a fact the description does not give, the agent asks |

Two simpler methods were scored on the same products, to see whether the agent is needed at all: the reasoning model asked for the code with nothing to read, and the reasoning model shown the top 20 search results and asked to choose one.

The agent is built with LangGraph. The code is in the [Landed](https://github.com/barrett-curry/landed) repository.

## Data

**The schedule.** The 2026 schedule from the US International Trade Commission, Revision 24: 31,860 rows, of which 11,414 carry a rate. Each rate line was embedded as the chain of descriptions above it plus its own. These texts are short. The average is 273 bytes and 65 tokens, and only 44 lines are longer than 256 tokens.

**The notes.** 845 section and chapter notes, taken from the first pages of each published chapter, with a median length of 416 characters.

**The products.** Three sets, 64 products in all:

| Set | Products | What is in it |
|---|---|---|
| Development | 24 | Everyday products used while the system was built, such as "a cotton t-shirt" and "a jar of honey" |
| Held out | 24 | Everyday products written afterwards and not run until the first measurement |
| Hard | 16 | Products chosen to be difficult: five given only as a model number or product name, several where a chapter note changes the answer, and several that sit between two headings |

Each product has one expected tariff line at the eight digit level, which is the level that sets the duty.

## Experiment 1: five embedding models for search

Each model embedded all 11,414 lines. Each of the 24 development products was then searched exactly as written, and the results compared exactly in memory.

| Model | Runs on | Numbers per vector | Lines per second | Storage | Right line first | Right line in top 5 | Right heading in top 3 |
|---|---|---|---|---|---|---|---|
| all-MiniLM-L6-v2 | laptop | 384 | 125 | 18 MB | 12 | 17 | 20 |
| EmbeddingGemma-2 | GPU cluster | 768 | 243 | 35 MB | 10 | 11 | 17 |
| Qwen3-Embedding-0.6B | GPU cluster | 1,024 | 247 | 47 MB | 9 | 14 | 16 |
| Qwen3-Embedding-4B | GPU cluster | 2,560 | 88 | 117 MB | 11 | 17 | 22 |
| Qwen3-Embedding-8B | GPU cluster | 4,096 | 60 | 187 MB | 15 | 22 | 24 |

All counts are out of 24.

The largest model is the best on every measure and the only one that put the correct heading in the top three for every product. Size alone does not explain the ranking: the 384 number model beat two larger ones. The texts here are short, which suits a small model.

The largest model's vectors were then cut short, keeping only the first part of each:

| Numbers kept | Storage | Right line first | Right line in top 5 | Right heading in top 3 |
|---|---|---|---|---|
| 4,096 | 187 MB | 15 | 22 | 24 |
| 2,048 | 94 MB | 15 | 21 | 24 |
| 1,024 | 47 MB | 15 | 20 | 24 |
| 512 | 23 MB | 14 | 20 | 23 |
| 256 | 12 MB | 14 | 19 | 23 |
| 128 | 6 MB | 12 | 19 | 23 |

Cut to a quarter of its length, the model loses nothing on the first and last columns. Cut to 128 numbers, it still matches or beats every other model at full length. The accuracy comes from the model that made the vector, and most of the vector's length is optional. The agent experiments below use this model cut to 1,024 numbers.

Even the best result here, 15 of 24, means the top search result is wrong more than a third of the time.

## Experiment 2: the agent, with two reasoning models and two search models

The agent was run on all 64 products in four configurations: two reasoning models (Claude Haiku 5.5 and Qwen4-35B-A3B) with two search models (all-MiniLM-L6-v2 on a laptop, and Qwen3-Embedding-8B cut to 1,024). Each configuration was run three times. Nobody answered questions: when a fact was missing, the agent had to take the schedule's residual line and record what it assumed. Notes and lookup were on.

Correct tariff lines, for each of the three runs:

| Reasoning model | Search model | 48 everyday products | 16 hard products | Top search result alone, all 64 |
|---|---|---|---|---|
| Claude Haiku 5.5 | MiniLM, laptop | 47, 47, 47 | 14, 14, 16 | 24 |
| Claude Haiku 5.5 | Qwen3-Embedding-8B | 47, 46, 46 | 16, 14, 16 | 33 |
| Qwen4-35B-A3B | MiniLM, laptop | 46, 46, 47 | 14, 14, 14 | 24 |
| Qwen4-35B-A3B | Qwen3-Embedding-8B | 46, 47, 46 | 14, 12, 14 | 33 |

What this shows:

- **The agent is far better than search.** Search alone was right for 24 or 33 of 64. The agent was right for 59 to 63 of 64.
- **The embedding model made no visible difference under the agent.** The better search model was right nine more times out of 64 on its own. With the agent on top, the two columns of agent results cannot be told apart. The agent is shown several candidate headings, reads their text and can search again, so search only has to be close.
- **The runs are stable on everyday products.** Every run landed on 46 or 47 of 48. The development and held out halves scored within two products of each other.
- **The reasoning model matters on hard products.** Claude was right 14 to 16 times of 16. Qwen4 was right 12 to 14 times, and in every no-ask run it failed to classify one product at all, the one given only as a model number.
- **The correct heading was almost never missed on everyday products.** Eleven of twelve runs had the correct four digit heading for all 48. The errors are in the last digits.

## Experiment 3: what asking is worth

The same four configurations were run once more with a second model playing an importer who knows the product and answers the agent's questions.

| Reasoning model | Search model | 48 everyday, nobody to ask | 48 everyday, importer answering | 16 hard, nobody to ask | 16 hard, importer answering |
|---|---|---|---|---|---|
| Claude Haiku 5.5 | MiniLM, laptop | 47, 47, 47 | 48 | 14, 14, 16 | 15 |
| Claude Haiku 5.5 | Qwen3-Embedding-8B | 47, 46, 46 | 48 | 16, 14, 16 | 13 |
| Qwen4-35B-A3B | MiniLM, laptop | 46, 46, 47 | 46 | 14, 14, 14 | 15 |
| Qwen4-35B-A3B | Qwen3-Embedding-8B | 46, 47, 46 | 48 | 14, 12, 14 | 14 |

On everyday products, asking closed the last gap in three of four configurations. The products it fixed are ones where the description leaves out the deciding fact: whether an umbrella's shaft telescopes, whether a towel is terry, how large a bottle of olive oil is. The agent asked 0.4 to 0.7 questions per product.

On hard products, asking did not help. In three of the four runs with an importer answering, the smartwatch was classified as a wrist watch. In an earlier run the agent had asked whether the watch connects on its own or through a phone, was told through a phone, and concluded it was a watch. Customs treats it as a communication device. A correct answer to a question does not help when the agent draws the wrong conclusion from it.

## Experiment 4: what the notes and the lookup are worth

These are single runs on the 16 hard products, with Claude Haiku 5.5, the laptop search model and nobody to ask. With 16 products and one run each, the totals matter less than which products moved.

| Configuration | Right line | Right heading |
|---|---|---|
| Top search result alone | 3 | 8 |
| Agent, notes and lookup on | 14 | 16 |
| Agent, notes off | 13 | 16 |
| Agent, lookup off | 12 | 15 |
| Agent, after it was shown what each line's statistical rows name | 15 | 16 |

- **Notes.** With notes off, both sneaker products were classified as "sports footwear" at 4.3%. A note to chapter 64 limits that term to footwear with spikes or cleats and a short list such as ski boots. With the note in front of it, the agent classified both under footwear covering the ankle at 8.5% and cited the note. Without the note the duty was understated by half.
- **Lookup.** Without it, a product given as "AQ3366-601" could not be classified at all. With it, the agent identified a leather high top sneaker and classified it correctly. The lookup mattered less for well known product names, which the reasoning model could place from the name alone.
- **Statistical rows.** A frozen pizza was wrong in four runs out of four. The schedule puts pizza under a line that says only "Other", and the word "pizza" appears one level further down, in rows kept for statistics. Once the agent was shown what those rows name, it chose the correct line.

## Experiment 5: is the agent needed?

The agent makes about six model calls per product. To see what those calls buy, two simpler methods were scored on the same 64 products, one run each.

- **The model alone.** The reasoning model is given the product and asked for the eight digit code, with nothing to read.
- **Choosing from search.** The reasoning model is shown the top 20 search results, each with its code and full description, and asked to choose one. It may give a different code if none of them fits.

Correct tariff lines:

| Method | Reasoning model | Search model | 48 everyday products | 16 hard products |
|---|---|---|---|---|
| The model alone | Claude Haiku 5.5 | none | 33 | 8 |
| The model alone | Qwen4-35B-A3B | none | 30 | 4 |
| Choosing from search | Claude Haiku 5.5 | MiniLM, laptop | 46 | 11 |
| Choosing from search | Qwen4-35B-A3B | Qwen3-Embedding-8B | 46 | 9 |
| Agent, nobody to ask, three runs | Claude Haiku 5.5 | MiniLM, laptop | 47, 47, 47 | 14, 14, 16 |
| Agent, nobody to ask, three runs | Qwen4-35B-A3B | Qwen3-Embedding-8B | 46, 47, 46 | 14, 12, 14 |

- **The model alone knows the heading and not the line.** Claude named the correct four digit heading for all 48 everyday products and the correct line for 33. Of its 64 answers, 14 were codes that do not exist in the schedule. Qwen4 gave 12 codes that do not exist, and for 13 products it gave no answer: it used up its output limit while reasoning and never replied. Those 13 are counted as wrong.
- **On everyday products, choosing from search matches the agent.** It was right for 46 of 48 with both models, against 46 or 47 for the agent. The correct line was among the 20 results for 45 products with the small search model and 46 with the large one, so at this depth the two search models are again hard to tell apart. It takes one model call and one to two seconds, against six calls and 9 to 13 seconds.
- **On hard products the agent is ahead by three to five.** The correct line was among the 20 results for only 9 of 16 with either search model. With both models the single call missed three products that Experiment 4 traced to something only the agent is given. The bare model number needs the web lookup. The leather high top sneaker was put under sports footwear both times, with the correct line in front of the model, because the chapter note was not. The frozen pizza is named only in the statistical rows.
- **The model sometimes answered from memory.** When the correct line was not among the results, Claude still gave it for 6 products and Qwen4 for 2.

So the agent is not needed for everyday goods described in plain words. Search and one model call are as accurate and several times faster. What the agent adds is accuracy on goods given by model number or governed by a note, the ability to ask, which took three of four configurations to 48 of 48 in Experiment 3, and a record of the path taken, the notes read and the assumptions made. A single code comes with none of that.

## Which products fail

Across the twelve runs with nobody to ask, twelve products were missed at least once:

| Product | Set | Times missed, of 12 | Why |
|---|---|---|---|
| A folding umbrella | Held out | 7 | The line depends on a telescopic shaft, which the description does not state. Claude would not assume it. |
| A smartwatch | Hard | 7 | Classified as a wrist watch. The correct line rests on customs rulings, which the agent does not have. |
| AQ3366-601 | Hard | 6 | Qwen4 could not classify a bare model number in any run. Claude could in every run. |
| Cotton bath towels | Development | 4 | The line depends on whether the towel is terry. |
| Extra virgin olive oil | Held out | 4 | The line depends on the size of the container. |
| Wine glasses | Held out | 2 | The line depends on the value of each glass. |
| Rubber rain boots | Hard | 2 | Placed on a neighboring line in the correct heading. |
| An electric toothbrush | Hard | 2 | Classified as a brush and not as an appliance. |
| Four others | | 1 each | |

Most of the misses on everyday products are a missing fact. The misses on hard products are different: the agent had the facts and read the schedule wrongly, or the answer depends on a ruling.

## Cost and speed

| Reasoning model | Model calls per product | Tokens in | Tokens out | Seconds per product |
|---|---|---|---|---|
| Claude Haiku 5.5 | 6.4 | about 20,400 | about 2,170 | 13.3 |
| Qwen4-35B-A3B, university cluster | 6.4 | about 14,400 | about 1,600 | 9.4 |

At Anthropic's list price for Claude Haiku 5.5 in December 2026, $0.10 per million tokens in and $0.50 per million out, that is about $0.003 per product. The figures leave out the web lookup, which was used for 5 of the 64 products and is billed at $0.01 per search.

Thirteen seconds is too slow to run during a checkout. It does not have to be. A product's tariff line only needs to be worked out once, and after that the duty on an order is arithmetic. In the accompanying project, classification happens when a product is added to a catalog, and a quote for a cart is calculated from saved lines in about a millisecond.

## A result that did not hold up: the assumption flag

When the agent has to assume a fact, it records the assumption. The hope was that this would work as a review signal: check only the flagged products and catch the errors.

It catches the errors. In the six Claude runs with nobody to ask, every missed product carried a recorded assumption. But in those runs the agent recorded an assumption for 41 to 49 of the 64 products, so reviewing the flagged ones means reviewing most of them. With an importer answering, 14 to 20 of 64 were flagged and all but two of the nine misses were among them.

So the flag is close to complete and far too broad. As it stands, it tells a reviewer almost nothing that "check everything" would not. Narrowing it to assumptions that changed the line chosen is the obvious next step.

## After the study: the rules of interpretation

After the study was run, the classifier's instructions were extended to state the six General Rules of Interpretation, the rules a customs broker applies, and it was asked to name the rule behind each choice. The configuration with Claude Haiku 5.5 and the laptop search model was then run once more on all 64 products, with nobody to ask.

It chose the correct line for 46 of 48 everyday products and 14 of 16 hard ones. Before the change the same configuration gave 47, 47, 47 and 14, 14, 16. The kitchen knife set, missed in one of the three earlier runs, was right. Extra virgin olive oil and the smartwatch, right in all three earlier runs of this configuration, were missed, and both are products that other configurations had missed before.

One run cannot separate that from the variation between runs, so the fair reading is no clear change in either direction. The longer instructions raised the input from about 20,400 to about 22,700 tokens per product. The figures in Experiments 2 to 5 describe the agent as it was before this change.

## Limits

- **The expected lines were not reviewed by a customs broker.** They were set by reading the schedule and its notes. Two of the hard products, the smartwatch and the phone case, rest on how customs has ruled in the past, as best that is remembered.
- **The sets are small.** Sixty-four products cannot show a difference of a few percent, and three runs give a range, not a confidence interval.
- **The everyday sets lean easy.** They are products whose correct line could be confirmed from the wording of the schedule, which favors goods the schedule names plainly.
- **Experiment 1 used only the 24 development products.** The embedding model was chosen on the same products it was scored on.
- **The simulated importer knows the answer.** It is given the text of the correct line, so its answers are better than a real importer's would be.
- **Experiments 4 and 5 are single runs.** Run to run variation on the hard set is about two products. Choosing from search was run for two of the four pairings of reasoning model and search model.
- **Qwen4 alone was cut off by an output limit.** It gave no answer for 13 products because it ran out of room while reasoning. A higher limit might have recovered some of them.
- **Duty stops at the base rate.** Additional tariffs, such as those under Section 301 and Section 232, are outside this work.

## What would come next

- **Customs rulings as a third source.** The clearest remaining errors are ones a ruling would settle. The rulings are public.
- **Ten digit codes.** The agent stops at the eight digits that set the duty. A customs filing needs ten.
- **A larger product set reviewed by a broker.**
- **A narrower assumption flag,** as described above.
- **Choosing when to use the agent.** If one call is as good on everyday goods, the agent could be kept for the goods that call is likely to get wrong. Telling those apart in advance is untested.

## Reproducing this

The product sets and every result file are in `eval/`. Each result file records, for every product, the line chosen, the path to it, the reasoning, the assumptions, any question asked and its answer, and the tokens and time used.

The code that produced them is in this repository. `npm run embedding-study` runs Experiment 1, `npm run run-study` runs Experiments 2 and 3, and `npm run eval-baselines` runs Experiment 5.

## Acknowledgments

The GPU cluster and the Qwen and EmbeddingGemma models were provided by the Utah Tech computer science department. The code and analysis were developed with Claude as a coding assistant.
