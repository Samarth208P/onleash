import { Fragment } from 'react';

/** Keep real words and spaces for wrapping, selection and accessible names. */
export function Rise({ children }: { children: string }) {
  return children.split(' ').map((word, i) => (
    <Fragment key={i}>
      {i > 0 ? ' ' : null}
      <span className="rise-mask">
        <span style={{ animationDelay: Math.min(i, 5) * 55 + 'ms' }}>{word}</span>
      </span>
    </Fragment>
  ));
}
