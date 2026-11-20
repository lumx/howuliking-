export const testIds = {
  auth: {
    email: 'auth-email',
    requestCode: 'auth-request-code',
    code: 'auth-code',
    verify: 'auth-verify',
  },
  tabs: {
    home: 'tab-home',
    newRound: 'tab-new-round',
    profile: 'tab-profile',
  },
  home: {
    activity: 'home-activity',
    filters: 'home-filters',
    applyFilters: 'home-apply-filters',
  },
  draft: {
    choosePhoto: 'draft-choose-photo',
    title: 'draft-title',
    continue: 'draft-continue',
    editMoment: 'draft-edit-moment',
    send: 'draft-send',
    progress: 'draft-delivery-progress',
  },
  ballot: {
    score: (question: number, value: number) => `round-ballot-question-${question}-score-${value}`,
    review: 'round-ballot-review',
    edit: 'round-ballot-edit',
    submit: 'round-ballot-submit',
  },
  results: {
    overall: 'round-results-overall',
    question: (position: number) => `round-results-question-${position}-average`,
    ownScore: (position: number) => `round-results-question-${position}-own-score`,
  },
} as const;
