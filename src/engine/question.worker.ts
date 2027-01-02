import { createPlanner } from './questionEngine.ts'
import type { QuestionWorkerRequest, QuestionWorkerResponse } from './questionEngine.ts'

const scope = self as unknown as DedicatedWorkerGlobalScope
let latest = -1
scope.onmessage = ({ data }:MessageEvent<QuestionWorkerRequest>)=>{
  if (data.type!=='PLAN_QUESTION' || data.rev.requestId<=latest) return
  const { rev, wardrobe, candidate, constraints } = data
  latest = rev.requestId
  const slice = Math.min(12, Math.max(1,data.sliceMs || 10))
  const planner = createPlanner(wardrobe,candidate,constraints,rev)
  const end = planner.start+29
  function advance(start:number) {
    if (latest!==rev.requestId) return
    const output = planner.step(Math.min(end,start+slice-.3))
    const done = output.questionReply.state==='complete' || performance.now()>=end-2
    const message:QuestionWorkerResponse = { type:done ? 'QUESTION_READY' : 'QUESTION_PROGRESS',rev,output }
    scope.postMessage(message)
    if (!done) setTimeout(()=>advance(performance.now()),0)
  }
  advance(planner.start)
}
