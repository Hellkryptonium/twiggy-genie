import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { useRef, useState } from 'react';
import tiffin from '../../assets/tiffin.webp';
import { Button } from '../../components/ui/Button';
import { postAuth, sessionQuery } from './session';

function textField(fields: FormData, key: string) {
  const value = fields.get(key);
  return typeof value === 'string' ? value : '';
}

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const signup = mode === 'signup';
  const form = useRef<HTMLFormElement>(null);
  const [visible, setVisible] = useState(false);
  const client = useQueryClient();
  const auth = useMutation({
    networkMode: 'always',
    // Read the fields at submission. Passwords never become mutation variables.
    mutationFn: async () => {
      const fields = new FormData(form.current!);
      const name = textField(fields, 'name').trim();
      if (signup && !name) throw new Error('Please enter your name.');
      await postAuth(signup ? 'sign-up/email' : 'sign-in/email', {
        ...(signup && { name }),
        email: textField(fields, 'email').trim(),
        password: textField(fields, 'password'),
      });
      await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
      if (client.getQueryData(sessionQuery.queryKey) === null)
        throw new Error('Please enable cookies and sign in again.');
    },
  });
  const action = signup ? 'Create account' : 'Sign in';

  return (
    <main className="mx-auto grid w-full max-w-5xl grow content-center items-center gap-4 py-7 md:grid-cols-2 md:gap-12 md:py-12">
      <img
        src={tiffin}
        width="1536"
        height="1024"
        fetchPriority="high"
        alt=""
        className="mx-auto w-[clamp(8rem,28svh,15rem)] md:w-full"
      />
      <section className="mx-auto w-full max-w-sm">
        <h1 className="text-center font-display text-[clamp(2.2rem,5.4vw,3.2rem)] leading-tight font-extrabold tracking-[-0.045em] md:text-left">
          {signup ? (
            <>
              Join <em className="text-terracotta">Twiggy Genie</em>
            </>
          ) : (
            <>
              Welcome <em className="text-terracotta">back</em>
            </>
          )}
        </h1>
        <p className="mt-2 mb-6 text-center text-coffee/75 md:text-left">
          {signup
            ? 'Create an account to get started.'
            : 'Sign in to start your next meal.'}
        </p>
        <form
          method="post"
          ref={form}
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!auth.isPending) auth.mutate();
          }}
          onChange={() => {
            if (auth.isError) auth.reset();
          }}
        >
          {signup && (
            <div>
              <label htmlFor="name" className="text-sm font-semibold">
                Name
              </label>
              <input
                id="name"
                name="name"
                autoComplete="name"
                placeholder="Your name"
                required
                maxLength={100}
                readOnly={auth.isPending}
                className="field"
              />
            </div>
          )}
          <div>
            <label htmlFor="email" className="text-sm font-semibold">
              Email address
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              required
              readOnly={auth.isPending}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="password" className="text-sm font-semibold">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                name="password"
                type={visible ? 'text' : 'password'}
                autoComplete={signup ? 'new-password' : 'current-password'}
                placeholder={signup ? 'At least 8 characters' : 'Your password'}
                minLength={signup ? 8 : undefined}
                maxLength={signup ? 128 : undefined}
                required
                readOnly={auth.isPending}
                className="field pr-13"
              />
              <button
                type="button"
                className="absolute right-1 bottom-0 grid size-12 place-items-center rounded-full text-coffee/70 hover:text-terracotta"
                aria-label={visible ? 'Hide password' : 'Show password'}
                onClick={() => setVisible(!visible)}
              >
                {visible ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
            </div>
          </div>
          {auth.isError && (
            <p role="alert" className="text-sm font-medium text-terracotta">
              {auth.error.message}
            </p>
          )}
          <Button
            type="submit"
            className="mt-2 h-12 w-full text-base"
            disabled={auth.isPending}
          >
            {auth.isPending
              ? signup
                ? 'Creating account…'
                : 'Signing in…'
              : action}
            <ArrowRight size={18} aria-hidden />
          </Button>
        </form>
        <p className="mt-6 text-center text-sm">
          {signup ? 'Already have an account?' : 'New to Twiggy Genie?'}{' '}
          <Link
            to={signup ? '/login' : '/signup'}
            className="font-bold text-terracotta underline-offset-4 hover:underline"
          >
            {signup ? 'Sign in' : 'Sign up'}
          </Link>
        </p>
      </section>
    </main>
  );
}
