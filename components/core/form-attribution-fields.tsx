'use client';

import { useEffect, useState } from 'react';
import { ATTRIBUTION_FIELDS, getSubmissionAttribution, type SubmissionAttribution } from '@/lib/form-attribution';

export default function FormAttributionFields() {
  const [attribution, setAttribution] = useState<SubmissionAttribution>({});

  useEffect(() => {
    setAttribution(getSubmissionAttribution());
  }, []);

  return (
    <>
      {ATTRIBUTION_FIELDS.map(name => (
        <input key={name} type="hidden" name={name} value={attribution[name] || ''} readOnly />
      ))}
      <input type="hidden" name="hutk" value={attribution.hutk || ''} readOnly />
    </>
  );
}
