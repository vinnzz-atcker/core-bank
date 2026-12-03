import { getBanks, getUserSession } from './actions';
import LoginPortal from '@/components/LoginPortal';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const session = await getUserSession();
  const banks = session ? await getBanks() : [];

  return <LoginPortal initialSuccess={!!session} initialBanks={banks} />;
}
