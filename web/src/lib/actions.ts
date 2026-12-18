import { toast } from 'sonner'
import type { JobSummary, Status } from '@shared/types'
import { useSetStatus } from '@/lib/api'

const MESSAGES: Partial<Record<Status, string>> = {
  ignored: 'Offerta scartata',
  applied: 'Segnata come inviata. Bel lavoro!',
  interview: 'Colloquio segnato. In bocca al lupo!',
  offer: 'Offerta ricevuta. Complimenti!',
  rejected: 'Segnata come rifiutata',
  new: 'Riportata tra le offerte da valutare',
  prepared: 'Segnata come pronta da inviare',
}

const message = (status: Status, hasDescription: boolean) =>
  status === 'shortlisted'
    ? hasDescription
      ? 'In Candidature: Claude prepara il pacchetto da solo'
      : 'In Candidature: incolla il testo dell’annuncio e Claude lo prepara'
    : (MESSAGES[status] ?? 'Stato aggiornato')

/** Change a job's status with a toast that can undo it. */
export function useMove() {
  const set = useSetStatus()
  return (job: Pick<JobSummary, 'id' | 'status' | 'title'>, status: Status) => {
    const previous = job.status
    set.mutate(
      { id: job.id, status },
      {
        onSuccess: (saved) =>
          toast(message(status, saved.hasDescription), {
            description: job.title,
            action: { label: 'Annulla', onClick: () => set.mutate({ id: job.id, status: previous }) },
          }),
      },
    )
  }
}
