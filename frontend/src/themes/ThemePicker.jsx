import React, { useId } from 'react';
import { THEMES } from './themes';

export default function ThemePicker({ theme, onChoose }) {
  const name = useId();
  return (
    <fieldset className="themes"><legend>Theme: {theme.name}</legend>
      {THEMES.map((t) => (
        <label key={t.id} className="themed" data-theme={t.id} title={t.name}><input type="radio" name={name} checked={t.id === theme.id} onChange={() => onChoose(t.id)} aria-label={t.name} /><span aria-hidden="true"><i /><i /><i /><i /></span></label>
      ))}
    </fieldset>
  );
}
