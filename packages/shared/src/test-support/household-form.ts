// A small form that uses every question type once. Shared by the unit tests.
export const householdForm = {
  questions: [
    { id: 'respondent_name', type: 'short_text', label: 'Respondent name', required: true },
    { id: 'notes', type: 'long_text', label: 'Notes', required: false },
    {
      id: 'household_size',
      type: 'number',
      label: 'How many people live here?',
      required: true,
      min: 1,
      max: 50,
    },
    {
      id: 'water_source',
      type: 'single_choice',
      label: 'Main source of drinking water',
      required: true,
      choices: [
        { id: 'piped', label: 'Piped water' },
        { id: 'well', label: 'Well' },
        { id: 'other', label: 'Other' },
      ],
    },
    {
      id: 'assets',
      type: 'multiple_choice',
      label: 'Which of these does the household own?',
      required: false,
      choices: [
        { id: 'radio', label: 'Radio' },
        { id: 'phone', label: 'Mobile phone' },
        { id: 'bicycle', label: 'Bicycle' },
      ],
    },
    { id: 'visit_date', type: 'date', label: 'Date of visit', required: true },
    { id: 'consent', type: 'yes_no', label: 'Did the respondent consent?', required: true },
  ],
};

/** Valid answers for householdForm. */
export const validHouseholdAnswers = {
  respondent_name: 'Thandi',
  notes: 'Visited in the morning.',
  household_size: 4,
  water_source: 'well',
  assets: ['radio', 'phone'],
  visit_date: '2026-11-17',
  consent: true,
};
