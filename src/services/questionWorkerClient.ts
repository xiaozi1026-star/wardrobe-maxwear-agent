import type { FiveDimGarment, Revision, UserConstraints } from '../engine/types.ts'
import {
  planDiagnosticQuestion,
  type QuestionPlanOutput,
  type QuestionWorkerRequest,
  type QuestionWorkerResponse,
} from '../engine/index.ts'

export interface QuestionPlanCallback {
  onProgress?: (output: QuestionPlanOutput) => void
  onReady: (output: QuestionPlanOutput) => void
}

/**
 * Manages the Dedicated Web Worker (`src/engine/question.worker.ts`) for 30ms EVSI
 * diagnostic questioning with monotonic revision guards and automatic main-thread fallback.
 */
class QuestionWorkerBridge {
  private worker: Worker | null = null
  private workerBroken = false
  private requestSeq = 0
  private latestRequestId = 0
  private activeCallbacks = new Map<number, QuestionPlanCallback>()

  private ensureWorker(): Worker | null {
    if (this.workerBroken || typeof Worker === 'undefined') return null
    if (this.worker) return this.worker
    try {
      const w = new Worker(new URL('../engine/question.worker.ts', import.meta.url), {
        type: 'module',
      })
      w.onmessage = (event: MessageEvent<QuestionWorkerResponse>) => {
        const msg = event.data
        if (!msg || !msg.rev) return
        if (msg.rev.requestId !== this.latestRequestId) {
          this.activeCallbacks.delete(msg.rev.requestId)
          return
        }
        const cb = this.activeCallbacks.get(msg.rev.requestId)
        if (!cb) return
        if (msg.type === 'QUESTION_PROGRESS') {
          cb.onProgress?.(msg.output)
        } else if (msg.type === 'QUESTION_READY') {
          this.activeCallbacks.delete(msg.rev.requestId)
          cb.onReady(msg.output)
        }
      }
      w.onerror = () => {
        this.workerBroken = true
        this.worker?.terminate()
        this.worker = null
      }
      this.worker = w
      return w
    } catch {
      this.workerBroken = true
      return null
    }
  }

  plan(
    wardrobe: readonly FiveDimGarment[],
    candidate: FiveDimGarment,
    constraints: UserConstraints,
    revs: { wardrobeRev: number; posteriorRev: number; contextRev: number },
    callbacks: QuestionPlanCallback,
  ): number {
    const requestId = ++this.requestSeq
    this.latestRequestId = requestId
    const rev: Revision = {
      requestId,
      wardrobeRev: revs.wardrobeRev,
      posteriorRev: revs.posteriorRev,
      contextRev: revs.contextRev,
      rulesRev: 1,
      actionsRev: 1,
    }

    const worker = this.ensureWorker()
    if (!worker) {
      const output = planDiagnosticQuestion(wardrobe, candidate, constraints, rev, 28)
      callbacks.onReady(output)
      return requestId
    }

    this.activeCallbacks.set(requestId, callbacks)
    const req: QuestionWorkerRequest = {
      type: 'PLAN_QUESTION',
      rev,
      wardrobe: [...wardrobe],
      candidate,
      constraints,
      sliceMs: 8,
    }

    try {
      worker.postMessage(req)
    } catch {
      this.workerBroken = true
      this.activeCallbacks.delete(requestId)
      const output = planDiagnosticQuestion(wardrobe, candidate, constraints, rev, 28)
      callbacks.onReady(output)
    }

    return requestId
  }

  dispose(): void {
    this.activeCallbacks.clear()
    if (this.worker) {
      this.worker.terminate()
      this.worker = null
    }
  }
}

export const questionWorkerClient = new QuestionWorkerBridge()
