import './waiting.css';

/** A named wait that holds the space its content will need, so the page doesn't jump. */
export function Waiting({ label, tall = false }: { label: string; tall?: boolean }) {
  return (
    <div className={'waiting' + (tall ? ' tall' : '')}>
      <p role="status">{label}</p>
      <div aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}
