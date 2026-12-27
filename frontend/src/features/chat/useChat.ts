import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { sessionQuery } from '../auth/session';
import { cartQuery, type Cart } from '../cart/cart';
import {
  ChatError,
  OfflineChatError,
  historyQuery,
  isApproval,
  sendChat,
  type Preview,
  type Turn,
} from './chat';

function matchesPreview(cart: Cart, preview: Cart) {
  return (
    cart.checkout_ready &&
    cart.restaurant_id === preview.restaurant_id &&
    cart.total === preview.total &&
    cart.eta_minutes === preview.eta_minutes &&
    cart.items.length === preview.items.length &&
    cart.items.every(
      (item, i) =>
        item.dish_id === preview.items[i].dish_id &&
        item.quantity === preview.items[i].quantity &&
        item.subtotal === preview.items[i].subtotal,
    )
  );
}

// The composer, cards and cart all submit to the same serial Genie conversation.
export function useChat(profileId: string) {
  const client = useQueryClient();
  const history = useQuery(historyQuery(profileId));
  const cart = useQuery(cartQuery(profileId));
  const [live, setLive] = useState<Turn>();
  const [preview, setPreview] = useState<Preview>();
  const stream = useRef<AbortController | null>(null);
  const turns = history.data ?? [];

  useEffect(() => () => stream.current?.abort(), []);
  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(
      () => setPreview(undefined),
      preview.expires - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [preview]);

  const active =
    preview && cart.isSuccess && matchesPreview(cart.data, preview.cart)
      ? preview
      : undefined;
  useEffect(() => {
    if (preview && cart.isSuccess && !active) setPreview(undefined);
  }, [preview, cart.isSuccess, active]);
  const send = useMutation({
    retry: false,
    gcTime: 0,
    networkMode: 'always',
    mutationFn: async (message: string) => {
      const controller = new AbortController();
      stream.current = controller;
      const replyTo =
        isApproval(message) || /^no[.!]?$/i.test(message) ? active : undefined;
      setPreview(undefined);
      setLive({ message, reply: '', trace: [] });
      return sendChat(profileId, message, replyTo, controller.signal, setLive);
    },
    onSuccess: ({ turn, preview }) => {
      if (stream.current?.signal.aborted) return;
      client.setQueryData(
        historyQuery(profileId).queryKey,
        [...turns, turn].slice(-20),
      );
      if (preview) {
        client.setQueryData(cartQuery(profileId).queryKey, preview.cart);
        setPreview(preview);
      }
    },
    onError: async (error) => {
      if (stream.current?.signal.aborted || error instanceof OfflineChatError)
        return;
      if (
        error instanceof ChatError &&
        [401, 404, 409].includes(error.status ?? 0)
      )
        await client.invalidateQueries({ queryKey: sessionQuery.queryKey });
      if (!stream.current?.signal.aborted) await history.refetch();
    },
    onSettled: (_result, error, message) => {
      stream.current = null;
      setLive(undefined);
      if (error instanceof OfflineChatError) return;
      // Placement can commit even if the final chat response never arrives.
      if (isApproval(message))
        void client.invalidateQueries({
          queryKey: ['recent-orders', profileId],
        });
      void client.invalidateQueries({
        queryKey: cartQuery(profileId).queryKey,
      });
    },
  });

  const clear = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async () => {
      setPreview(undefined);
      const response = await fetch('/api/genie/history', {
        method: 'DELETE',
        headers: { 'X-Profile-Id': profileId },
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error('Couldn’t clear chat.');
    },
    onSuccess: () => {
      send.reset();
      client.setQueryData(historyQuery(profileId).queryKey, []);
    },
    onError: () => history.refetch(),
  });
  const busy = send.isPending || clear.isPending || !!live;
  const disabled = busy || !history.isSuccess;
  function submit(message: string) {
    if (!disabled && !stream.current) {
      clear.reset();
      send.mutate(message);
    }
  }
  return {
    cart,
    history,
    turns,
    live,
    send,
    submit,
    busy,
    disabled,
    active,
    clear,
  };
}
