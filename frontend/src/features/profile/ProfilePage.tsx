import tiffin from '../../assets/tiffin.webp';
import { ProfileForm } from './ProfileForm';
import type { SavedProfile } from './profile';

export function ProfilePage({ saved }: { saved?: SavedProfile }) {
  return (
    <main className="mx-auto grid w-full max-w-6xl grow content-center items-center gap-5 py-6 lg:grid-cols-[4fr_5fr] lg:gap-16 lg:py-10">
      <div className="text-center">
        <img
          src={tiffin}
          alt=""
          width="1536"
          height="1024"
          className="mx-auto mb-3 w-36 sm:w-48 lg:mb-6 lg:w-full lg:max-w-sm"
        />
        <h1 className="font-display text-[clamp(2rem,5vw,3.25rem)] leading-tight font-extrabold tracking-[-0.045em]">
          {saved ? 'Edit' : 'Your food'}{' '}
          <em className="text-terracotta">
            {saved ? 'preferences' : 'profile'}
          </em>
        </h1>
        <p className="mx-auto mt-2 max-w-sm text-balance text-coffee/75">
          {saved
            ? 'Saving keeps your cart. You’ll need a fresh preview before checkout.'
            : 'Tell Genie where to deliver and what to keep off your plate.'}
        </p>
      </div>
      <ProfileForm saved={saved} />
    </main>
  );
}
