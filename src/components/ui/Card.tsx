/**
 * Card — design-system `card`: surface bg, hairline border, radius 18, padding 18px 20px.
 */
import type { Component, JSX } from 'solid-js';
import { splitProps } from 'solid-js';

export interface CardProps extends JSX.HTMLAttributes<HTMLDivElement> {
  children: JSX.Element;
}

export const Card: Component<CardProps> = (props) => {
  const [local, rest] = splitProps(props, ['class', 'children']);
  return (
    <div
      class={`rounded-card border-line bg-surface border p-[18px_20px] ${local.class ?? ''}`}
      {...rest}
    >
      {local.children}
    </div>
  );
};
