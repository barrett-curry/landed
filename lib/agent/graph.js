'use strict'

const { StateGraph, START, END } = require('@langchain/langgraph')
const { State } = require('./state')
const { makeNodes, afterStart, afterShipment, dispatch, afterRate } = require('./nodes')

// Everywhere the classifier's loop can go next: one of the five actions, round again, on to the rate, or out.
const LOOP = ['search', 'look_up', 'walk', 'ask_user', 'settle', 'classify', 'rate', 'explain']

//   START -> look? -> intake -> ask_shipment? -> classify -> search | look_up | walk | ask_user | settle -> classify ...
//                                                                                       settle -> rate <-> ask_measures -> explain -> END
// modelFor returns a chat model for a provider name. deps supplies the search, the outline and the rate lines.
function buildGraph({ modelFor, deps, checkpointer }) {
  const nodes = makeNodes({ modelFor, deps })

  return new StateGraph(State)
    .addNode('look', nodes.look)
    .addNode('intake', nodes.intake)
    .addNode('ask_shipment', nodes.askShipment)
    .addNode('classify', nodes.classify)
    .addNode('search', nodes.search)
    .addNode('look_up', nodes.lookUpProduct)
    .addNode('walk', nodes.walk)
    .addNode('ask_user', nodes.askTheUser)
    .addNode('settle', nodes.settle)
    .addNode('rate', nodes.rate)
    .addNode('ask_measures', nodes.askMeasures)
    .addNode('explain', nodes.explain)
    .addConditionalEdges(START, afterStart, ['look', 'intake'])
    .addEdge('look', 'intake')
    .addConditionalEdges('intake', afterShipment, ['ask_shipment', 'classify', 'rate', 'explain'])
    .addConditionalEdges('ask_shipment', afterShipment, ['ask_shipment', 'classify', 'rate', 'explain'])
    .addConditionalEdges('classify', dispatch, LOOP)
    .addConditionalEdges('search', dispatch, LOOP)
    .addConditionalEdges('look_up', dispatch, LOOP)
    .addConditionalEdges('walk', dispatch, LOOP)
    .addConditionalEdges('ask_user', dispatch, LOOP)
    .addConditionalEdges('settle', dispatch, LOOP)
    .addConditionalEdges('rate', afterRate, ['ask_measures', 'explain'])
    .addEdge('ask_measures', 'rate')
    .addEdge('explain', END)
    .compile({ checkpointer })
}

module.exports = { buildGraph }
