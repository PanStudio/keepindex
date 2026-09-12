import { afterEach, describe, expect, it } from 'bun:test'
import { useAppStore } from '@/stores/app-store'
import { useJourneyStore } from '@/stores/journey-store'
import {
  REFINEMENT_DEFS,
  buildRefinementRequest,
  executeRefinement,
} from './answer-refinements'

const originalStreamAnswer = useAppStore.getState().streamAnswer
const originalStartResearch = useAppStore.getState().startResearch
const originalContinue = useAppStore.getState().continueConversation

afterEach(() => {
  useAppStore.setState({
    continueConversation: originalContinue,
    error: null, withheldDraft: null,
    streamAnswer: originalStreamAnswer,
    startResearch: originalStartResearch,
    isLoading: false,
    isResearching: false,
    activeRetrievalQuery: '',
  })
  useJourneyStore.setState({ nodes: [], edges: [] })
})

describe('answer refinement retrieval context', () => {
  it('keeps refinement verbs in the display query but out of every retrieval query', () => {
    for (const definition of REFINEMENT_DEFS) {
      const request = buildRefinementRequest(
        '  Rust versus Go memory safety  ',
        definition
      )

      expect(request.displayQuery).toBe(
        `${definition.label}: Rust versus Go memory safety`
      )
      expect(request.retrievalQuery).toBe('Rust versus Go memory safety')
      expect(request.retrievalQuery).not.toContain(`${definition.label}:`)
    }
  })

  it('removes stacked refinement labels from continued retrieval', () => {
    const definition = REFINEMENT_DEFS.find(({ key }) => key === 'proscons')!
    const request = buildRefinementRequest(
      'Counterarguments: ELI5: Rust versus Go memory safety',
      definition
    )

    expect(request.displayQuery).toBe(
      'Pros & Cons: Counterarguments: ELI5: Rust versus Go memory safety'
    )
    expect(request.retrievalQuery).toBe('Rust versus Go memory safety')
  })

  it('continues the accepted answer with the real refinement instruction', () => {
    const calls: unknown[] = []
    useAppStore.setState({ mode: 'ai', query: 'Rust versus Go memory safety', answer: 'A'.repeat(140), answerRequestId: 'accepted-parent', isLoading: false, error: null, withheldDraft: null,
      continueConversation: async (...args) => { calls.push(args) } })
    executeRefinement('counterarguments', 'ai')
    expect(calls).toEqual([['Present the strongest counterarguments and opposing views', 'ai']])
    useAppStore.setState({ error: 'Answer withheld' })
    executeRefinement('counterarguments', 'ai')
    expect(calls).toHaveLength(1)
  })

  it('escalates deeper work from an accepted answer into the same research conversation', () => {
    const calls: unknown[] = []
    useAppStore.setState({ mode: 'ai', query: 'SQLite WAL checkpoint strategy', answer: 'R'.repeat(140), answerRequestId: 'accepted-parent', isLoading: false, error: null, withheldDraft: null,
      continueConversation: async (...args) => { calls.push(args) } })
    executeRefinement('deeper', 'ai')
    expect(calls).toEqual([['Expand with more technical detail and nuance', 'research']])
  })
})
