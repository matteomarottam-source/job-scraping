import { toast } from 'sonner'
import type { JobSummary, Status } from '@shared/types'
import { useAgentName, useSetStatus } from '@/lib/api'
import { WEB } from '@/lib/mode'

const MESSAGES: Partial<Record<Status, string>> = {
  ignored: 'Offerta scartata',
  applied: 'Segnata come inviata. Bel lavoro!',
  interview: 'Colloquio segnato. In bocca al lupo!',
  offer: 'Offerta ricevuta. Complimenti!',
  rejected: 'Segnata come rifiutata',
  new: 'Riportata tra le offerte da valutare',
  prepared: 'Segnata come pronta da inviare',
}

const message = (status: Status, hasDescription: boolean, agent: string) =>
  status === 'shortlisted'
    ? WEB
      ? 'In Candidature: candidati sul sito e segna come inviata'
      : hasDescription
      ? `In Candidature: ${agent} prepara il pacchetto da solo`
      : `In Candidature: incolla il testo dell’annuncio e ${agent} lo prepara`
    : (MESSAGES[status] ?? 'Stato aggiornato')

/** Change a job's status with a toast that can undo it. */
export function useMove() {
  const set = useSetStatus()
  const agent = useAgentName()
  return (job: Pick<JobSummary, 'id' | 'status' | 'title'>, status: Status) => {
    const previous = job.status
    set.mutate(
      { id: job.id, status },
      {
        onSuccess: (saved) =>
          toast(message(status, saved.hasDescription, agent), {
            description: job.title,
            action: { label: 'Annulla', onClick: () => set.mutate({ id: job.id, status: previous }) },
          }),
      },
    )
  }
}
