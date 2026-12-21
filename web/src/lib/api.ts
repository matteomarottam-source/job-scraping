import { useMemo } from 'react'
import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type {
  JobDetail, JobList, Overview, PackageText, Prefs, ProfileState, PublicTask, SectorCount, SettingsData, Status, TailorQueue,
} from '@shared/types'
import { DEFAULT_PASSIONS, TRACK_LABEL } from '@/lib/format'
import { WEB } from '@/lib/mode'

export class ApiError extends Error {}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  if (WEB) {
    // web version: the same requests, answered in the browser (see lib/browser/backend.ts)
    const { handle } = await import('./browser/backend')
    try {
      return (await handle(url, init)) as T
    } catch (e) {
      throw new ApiError(e instanceof Error ? e.message : 'Errore')
    }
  }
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

/** The agent CLI in use, as said in sentences ("Claude", "Codex", "Gemini"). */
export function useAgentName(): string {
  return useOverview().data?.agent.short ?? 'Claude'
}

const agentName = () => queryClient.getQueryData<Overview>(['overview'])?.agent.short ?? 'Claude'

/** The sectors the user loves (Settings). */
export function usePassions(): string[] {
  return useOverview().data?.passions ?? DEFAULT_PASSIONS
}

export const useSettings = () =>
  useQuery({ queryKey: ['settings'], queryFn: () => request<SettingsData>('/api/settings'), staleTime: 60_000 })

/** Names of the roles: the ready-made tracks and the user's own roles (r1, r2…). */
export function useRoleLabels(): Record<string, string> {
  const custom = useSettings().data?.prefs.custom_roles
  return useMemo(
    () => ({ ...TRACK_LABEL, ...Object.fromEntries((custom ?? []).map((r) => [r.id, r.label])) }),
    [custom],
  )
}

export const useProfile = () =>
  useQuery({
    queryKey: ['profile'],
    queryFn: () => request<ProfileState>('/api/profile'),
    refetchInterval: (q) => (q.state.data?.running ? 3_000 : false),
  })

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

/** Where an offer stands in the agent's queue: preparing now, waiting (1 = next), or not queued. */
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
        toast.success(`${agentName()} ha iniziato a preparare il pacchetto`, { description: 'Ci vogliono alcuni minuti. Puoi continuare a usare l’app.' })
      } else {
        toast.success('Messa in coda', { description: `${agentName()} la prepara appena finisce quelle prima.` })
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
      toast.success(`${agentName()} prepara ${n} ${n === 1 ? 'pacchetto' : 'pacchetti'}, uno alla volta`, {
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

export function useSaveSettings() {
  const qc = useQueryClient()
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (prefs: Prefs) => request<SettingsData>('/api/settings', { method: 'PUT', body: JSON.stringify({ prefs }) }),
    onSuccess: (data) => {
      qc.setQueryData(['settings'], data)
      toast.success('Impostazioni salvate', { description: 'Ricalcolo i punteggi delle offerte con le nuove preferenze.' })
      invalidate()
    },
    onError: (e) => toast.error(e.message),
  })
}

function useProfileMutation<T>(fn: (arg: T) => Promise<ProfileState>, done: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (state) => {
      qc.setQueryData(['profile'], state)
      qc.invalidateQueries({ queryKey: ['tasks'] })
      toast.success(done, { description: `${agentName()} ci mette qualche minuto: puoi restare su questa pagina.` })
    },
    onError: (e) => toast.error(e.message),
  })
}

export function useUploadCv() {
  return useProfileMutation(async (file: File) => {
    if (WEB) throw new ApiError('Nella versione web questa funzione arriva più avanti')
    const body = new FormData()
    body.append('file', file)
    const res = await fetch('/api/profile/cv', { method: 'POST', headers: { 'X-Jobhunt': '1' }, body })
    if (!res.ok) throw new ApiError((await res.json().catch(() => ({}))).error ?? `Errore ${res.status}`)
    return res.json() as Promise<ProfileState>
  }, 'CV caricato')
}

export function useSendAnswers() {
  return useProfileMutation(
    (answers: Record<string, string>) =>
      request<ProfileState>('/api/profile/answers', { method: 'POST', body: JSON.stringify({ answers }) }),
    'Risposte inviate',
  )
}

/** Moves profile, CVs and interview to HOME/archivio: for when someone else's CV was uploaded. */
export function useResetProfile() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => request<ProfileState & { archived: string }>('/api/profile/reset', { method: 'POST', body: '{}' }),
    onSuccess: ({ archived, ...state }) => {
      qc.setQueryData(['profile'], state)
      qc.invalidateQueries() // preferences, overview and scores may all have changed
      toast.success('Profilo azzerato', { description: `Il vecchio profilo è in ${archived}. Ora carica il tuo CV.` })
    },
    onError: (e) => toast.error(e.message),
  })
}

export function useStartOnboard() {
  return useProfileMutation(() => request<ProfileState>('/api/profile/onboard', { method: 'POST', body: '{}' }), 'Profilo in aggiornamento')
}

// ------------------------------------------------------------------ web version: your data in a file
const MAX_IMPORT_BYTES = 20 * 1024 * 1024

/** Downloads preferences, statuses and notes as a JSON file (web version only). */
export function useExportData() {
  return useMutation({
    mutationFn: async () => {
      const { getArchive } = await import('./browser/backend')
      const data = await getArchive().exportData()
      const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = `jobhunt-archivio-${data.exportedAt.slice(0, 10)}.json`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
      return Object.keys(data.jobs).length
    },
    onSuccess: (n) => toast.success('Archivio scaricato', { description: `${n} ${n === 1 ? 'offerta' : 'offerte'} con stato o note, più le preferenze.` }),
    onError: (e) => toast.error(e.message),
  })
}

/** Replaces this browser's data with an exported file (web version only). */
export function useImportData() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (file: File) => {
      if (file.size > MAX_IMPORT_BYTES) throw new ApiError('File troppo grande (massimo 20 MB)')
      const { getArchive } = await import('./browser/backend')
      try {
        return await getArchive().importData(await file.text())
      } catch (e) {
        throw new ApiError(e instanceof Error ? e.message : 'Importazione non riuscita')
      }
    },
    onSuccess: ({ jobs }) => {
      qc.invalidateQueries()
      toast.success('Archivio importato', { description: `${jobs} ${jobs === 1 ? 'offerta' : 'offerte'} con stato o note.` })
    },
    onError: (e) => toast.error(e.message),
  })
}

// ------------------------------------------------------------------ web version: the account
export type Account = { email: string; name: string | null; role: 'admin' | 'user' }

/** Who is logged in on the site (the Worker's /auth/me). Null where there is no login, as in `npm run dev:web`. */
export function useAccount() {
  return useQuery({
    queryKey: ['account'],
    enabled: WEB,
    retry: false,
    staleTime: Infinity,
    queryFn: async (): Promise<Account | null> => {
      const res = await fetch('/auth/me', { headers: { Accept: 'application/json' } })
      if (!res.ok || !(res.headers.get('Content-Type') ?? '').includes('json')) return null
      return res.json() as Promise<Account>
    },
  })
}

/** Closes the session on the server, then the login page. The data of this browser stays here. */
export async function logout() {
  await fetch('/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null)
  location.assign('/auth/login')
}
