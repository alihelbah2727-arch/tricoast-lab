// Story strips for the Whole job tests: one step per stage of the job, in order,
// marked where the app did not do what it should.

const story = (r) => {
  const stages = r.evidence?.stages || [];
  if (!stages.length) return null;
  const bad = stages.filter((s) => !s.ok);
  const first = bad[0];
  return {
    headline: bad.length
      ? `The job runs from the lead email to the final payment, but goes wrong at stage ${first.n} of ${stages.length}: ${first.title.toLowerCase()}.`
      : `One job followed through all ${stages.length} stages, from the lead email to the final payment: every stage did what it should.`,
    impact_big: bad.length
      ? first.checks.filter((c) => !c.ok).map((c) => c.got).join('; ')
      : 'This is what good looks like: lead, quote, signature, sale, three payments, start date, materials',
    steps: stages.map((s) => {
      const failed = s.checks.filter((c) => !c.ok);
      return {
        icon: s.icon, who: s.who, title: `Stage ${s.n}: ${s.title}`,
        detail: (failed.length ? failed : s.checks).map((c) => c.got).filter(Boolean).join(' · '),
        state: s.ok ? 'ok' : 'bad',
        ...(failed.length ? { should: failed.map((c) => c.what).join('; ') } : {}),
      };
    }),
  };
};

export default { J01: story, J02: story };
