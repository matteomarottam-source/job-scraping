import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type {
  JobDetail, JobList, Overview, PackageText, PublicTask, SectorCount, Status, TailorQueue,
} from '@shared/types'

export class ApiError extends Error {}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Jobhunt': '1', ...init?.headers },
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new ApiError(body.error ?? `Errore ${res.status}`)
  }
  return res.json() as Promise<T>
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: true, retry: 1 } },
})

export interface JobFilters {
  status?: string
  q?: string
  sort?: string
  track?: string
  tier?: string
  level?: string
  sector?: string
  min_score?: number
  limit?: number
  offset?: number
}

const qs = (f: JobFilters) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== '' && v !== 0) p.set(k, String(v))
  return p.toString()
}

// ------------------------------------------------------------------ queries
export const useOverview = () =>
  useQuery({ queryKey: ['overview'], queryFn: () => request<Overview>('/api/overview') })

export const useJobs = (f: JobFilters) =>
  useQuery({
    queryKey: ['jobs', f],
    queryFn: () => request<JobList>(`/api/jobs?${qs(f)}`),
    placeholderData: (prev) => prev,
  })

export const useJob = (id: number) =>
  useQuery({
    queryKey: ['job', id],
    queryFn: () => request<JobDetail>(`/api/jobs/${id}`),
    refetchInterval: (q) => (q.state.data?.tailoring ? 3_000 : false),
  })

export const usePackageText = (id: number, name: 'report' | 'answers' | 'outreach', enabled: boolean) =>
  useQuery({
    queryKey: ['text', id, name],
    queryFn: () => request<PackageText>(`/api/jobs/${id}/text/${name}`),
    enabled,
  })

/** How many offers each industry has in a view ('new', 'ignored', 'all'). */
export const useSectors = (status = 'new') =>
  useQuery({
    queryKey: ['sectors', status],
    queryFn: () => request<SectorCount[]>(`/api/sectors?status=${encodeURIComponent(status)}`),
    placeholderData: (prev) => prev,
  })

export const useTasks = () =>
  useQuery({
    queryKey: ['tasks'],
    queryFn: () => request<PublicTask[]>('/api/tasks'),
    refetchInterval: (q) => (q.state.data?.some((t) => t.status === 'running') ? 2_000 : 15_000),
  })

export const useTask = (id: string | null) =>
  useQuery({
    queryKey: ['task', id],
    queryFn: () => request<PublicTask>(`/api/tasks/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 1_500 : false),
  })

// ------------------------------------------------------------------ mutations
function useInvalidate() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'task' })
}

export function useSetStatus() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: ({ id, status }: { id: number; status: Status }) =>
      request<JobDetail>(`/api/jobs/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    onSuccess: invalidate,
    onError: (e) => toast.error(e.message),
  })
}

export function useSaveNotes(id: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (notes: string) =>
      request<JobDetail>(`/api/jobs/${id}`, { method: 'PATCH', body: JSON.stringify({ notes }) }),
    onSuccess: (job) => qc.setQueryData(['job', id], job),
    onError: (e) => toast.error(e.message),
  })
}

export function useSaveDescription(id: number) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (text: string) =>
      request<JobDetail>(`/api/jobs/${id}/description`, { method: 'PUT', body: JSON.stringify({ text }) }),
    onSuccess: (job) => {
      toast.success(`Annuncio salvato · nuovo punteggio ${job.score}`)
      invalidate()
    },
    onError: (e) => toast.error(e.message),
  })
}

export const useTailorQueue = () =>
  useQuery({
    queryKey: ['tailorQueue'],
    queryFn: () => request<TailorQueue>('/api/tailor/queue'),
    refetchInterval: (q) => (q.state.data?.running || q.state.data?.queue.length ? 3_000 : 20_000),
  })

/** Where an offer stands in Claude's queue: preparing now, waiting (1 = next), or not queued. */
export function useQueueSpot(id: number): 'running' | number | null {
  const { data } = useTailorQueue()
  if (data?.running === id) return 'running'
  const i = data?.queue.indexOf(id) ?? -1
  return i >= 0 ? i + 1 : null
}

export function useTailor() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (id: number) => request<TailorQueue>(`/api/jobs/${id}/tailor`, { method: 'POST' }),
    onSuccess: (q, id) => {
      if (q.running === id) {
        toast.success('Claude ha iniziato a preparare il pacchetto', { description: 'Ci vogliono alcuni minuti. Puoi continuare a usare l’app.' })
      } else {
        toast.success('Messa in coda', { description: 'Claude la prepara appena finisce quelle prima.' })
      }
      invalidate()
    },
    onError: (e) => toast.error(e.message),
  })
}

export function useTailorAll() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: () => request<TailorQueue>('/api/tailor/all', { method: 'POST', body: '{}' }),
    onSuccess: (q) => {
      const n = q.queue.length + (q.running ? 1 : 0)
      toast.success(`Claude prepara ${n} ${n === 1 ? 'pacchetto' : 'pacchetti'}, uno alla volta`, {
        description: 'Vanno da soli: li trovi in “Pronte da inviare” man mano che finiscono.',
      })
      invalidate()
    },
    onError: (e) => toast.error(e.message),
  })
}

export function useCollect() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: () => request<PublicTask>('/api/collect', { method: 'POST', body: '{}' }),
    onSuccess: () => {
      toast.success('Raccolta avviata', { description: 'Cerco nuove offerte: ci vogliono circa 10 minuti.' })
      invalidate()
    },
    onError: (e) => toast.error(e.message),
  })
}

export function useOpenFolder() {
  return useMutation({
    mutationFn: (id: number) => request<{ ok: true }>(`/api/jobs/${id}/open-folder`, { method: 'POST' }),
    onError: (e) => toast.error(e.message),
  })
}
