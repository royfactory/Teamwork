import type { MeDto } from '@weave/shared';
import { create } from 'zustand';
import { onSession } from '../api/client';

type State = { status: 'unknown' | 'anon' | 'authed'; me: MeDto | null };

export const useSession = create<State>(() => ({ status: 'unknown', me: null }));

onSession((s) =>
  useSession.setState(s ? { status: 'authed', me: s.user } : { status: 'anon', me: null }),
);
