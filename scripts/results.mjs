// Who took part and who was classified, in the results before 2023. Used by everything that counts races.
export const NOT_STARTED = /did not start|withdrew|excluded|did not qualify|did not prequalify/i;
export const NOT_ABLE = /injur|illness|unwell|safety concerns/i;
/** Whoever did 90% of the distance is classified, also without reaching the finish. most: laps of the winner */
export const isClassified = (r, most) => r.status !== 'Disqualified' && r.status !== 'Not classified'
  && (/^Finished|^\+\d|^Lapped/.test(r.status) || (Number(r.laps) || 0) >= Math.floor(most * 0.9) || Number(r.points) > 0);
