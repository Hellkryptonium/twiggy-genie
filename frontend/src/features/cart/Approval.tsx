import { Button } from '../../components/ui/Button';

export function Approval({
  total,
  second,
  disabled,
  submit,
  inCart = false,
}: {
  total: number;
  second: boolean;
  disabled: boolean;
  submit: (answer: 'yes' | 'no') => void;
  inCart?: boolean;
}) {
  const action = second
    ? 'Confirm again'
    : total > 2000
      ? 'Continue'
      : 'Place order';
  const amount = '₹' + total.toLocaleString('en-IN');
  return (
    <div
      className="flex flex-wrap items-center gap-2"
      aria-label={inCart ? 'Cart approval' : 'Checkout approval'}
      role="group"
    >
      {total > 2000 && (
        <p className="w-full text-sm font-semibold text-terracotta">
          {second
            ? 'Final confirmation'
            : 'Orders above ₹2,000 need two approvals.'}
        </p>
      )}
      <Button
        aria-label={inCart ? action + ' from cart · ' + amount : undefined}
        disabled={disabled}
        onClick={() => submit('yes')}
      >
        {action} · {amount}
      </Button>
      <Button
        variant="outline"
        disabled={disabled}
        onClick={() => submit('no')}
      >
        {inCart ? 'Decline in cart' : 'Decline'}
      </Button>
    </div>
  );
}
