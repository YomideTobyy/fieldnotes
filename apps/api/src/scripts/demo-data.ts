import type { FormDefinition } from '@fieldnotes/shared';

// Everything the demo project contains. EVERY person, answer and transcript
// here was made up for this file: nobody was interviewed, and any likeness to
// a real person is by accident. The phone numbers, email addresses and names
// are invented too; they are there so that a demo shows how personal details
// are removed before anything is sent to an AI service.

/** Says what it is, everywhere the project's name is shown. */
export const DEMO_PROJECT_NAME = 'DEMO (made-up data): livelihoods study';
export const DEMO_PROJECT_DESCRIPTION =
  'Every participant, answer and transcript in this project was made up by pnpm seed:demo. No real person took part. Add nothing real to it.';
/** The codes of the made-up participants: DEMO-001, DEMO-002, ... */
export const DEMO_PARTICIPANT_PREFIX = 'DEMO';
export const DEMO_CONSENT_NOTE = 'Made-up participant (demo data): no real person, no real consent form';

export const DEMO_SURVEY_TITLE = 'Livelihoods survey (demo)';
export const DEMO_SURVEY: FormDefinition = {
  questions: [
    { id: 'respondent_name', type: 'short_text', label: 'Respondent name', required: false, personal: true },
    { id: 'age', type: 'number', label: 'Age', required: true, min: 16, max: 100 },
    { id: 'years_here', type: 'number', label: 'Years living in Cape Town', required: true, min: 0, max: 80 },
    {
      id: 'main_work',
      type: 'single_choice',
      label: 'Main way of making a living',
      required: true,
      choices: [
        { id: 'trading', label: 'Trading / own shop' },
        { id: 'employed', label: 'Employed by someone' },
        { id: 'driving', label: 'Driving / transport' },
        { id: 'beauty', label: 'Hair and beauty' },
        { id: 'other', label: 'Other' },
      ],
    },
    { id: 'sends_money', type: 'yes_no', label: 'Sends money to family elsewhere', required: false },
    { id: 'hardest', type: 'long_text', label: 'What is the hardest part of making a living here?', required: false },
    { id: 'helps', type: 'long_text', label: 'What helps you most when money is short?', required: false },
  ],
};

export const DEMO_GUIDE_TITLE = 'Life story interview guide (demo)';
export const DEMO_GUIDE: FormDefinition = {
  questions: [
    { id: 'arrival', type: 'long_text', label: 'Tell me how you came to Cape Town.', required: false },
    { id: 'first_job', type: 'long_text', label: 'How did you find your first way of earning money here?', required: false },
    { id: 'now', type: 'long_text', label: 'How do you make a living now? Walk me through a normal week.', required: false },
    { id: 'networks', type: 'long_text', label: 'Who do you turn to when things are difficult?', required: false },
    { id: 'future', type: 'long_text', label: 'Where do you see yourself in five years?', required: false },
  ],
};

export interface DemoInterview {
  /** The interviewer's notes, by guide question; `followUp` is a question asked on the spot. */
  notes: { question: string; notes: string; followUp?: { prompt: string; notes: string } }[];
  transcript: string;
}

export interface DemoParticipant {
  /** How many days ago they were "interviewed". */
  daysAgo: number;
  recordingConsent: boolean;
  survey: Record<string, unknown>;
  interview?: DemoInterview;
}

export const DEMO_PARTICIPANTS: DemoParticipant[] = [
  {
    daysAgo: 24,
    recordingConsent: true,
    survey: {
      respondent_name: 'Chidi Madeupson',
      age: 34,
      years_here: 9,
      main_work: 'trading',
      sends_money: true,
      hardest: 'The rent for the stall goes up every January, but customers do not have more money. Chidi the trader must also eat, I always say.',
      helps: 'Our savings group. Each month one of us gets the whole pot. You can call the treasurer on 082 555 0134.',
    },
    interview: {
      notes: [
        { question: 'arrival', notes: 'Came by bus through Johannesburg; a cousin had already rented a room.' },
        {
          question: 'first_job',
          notes: 'Carried boxes at the market, then sold phone covers on commission.',
          followUp: { prompt: 'How long until you had your own stall?', notes: 'Three years. Paid for with the savings group pot, twice.' },
        },
        { question: 'networks', notes: 'Savings group first, church second. Never a bank.' },
      ],
      transcript: `Interviewer: Tell me how you came to Cape Town.
Participant: By bus. First Johannesburg, two weeks, then my cousin said come down, there is a room. I slept on his floor for five months.
Interviewer: How did you find your first way of earning money here?
Participant: At the market, carrying boxes at four in the morning. One trader saw I was never late. He gave me phone covers to sell, I kept a part of each one. That is how I learned the customers.
Interviewer: And how long until you had your own stall?
Participant: Three years. The savings group paid for it. When it was my month for the pot, I bought stock. The second time, I paid the deposit.
Interviewer: Who do you turn to when things are difficult?
Participant: The group. If you miss a payment they come to your door, but they come with food also. The bank wanted papers I did not have. The group wanted to know if I keep my word.
Interviewer: Where do you see yourself in five years?
Participant: A real shop, with a door that locks. And one person working for me who came the way I came.`,
    },
  },
  {
    daysAgo: 23,
    recordingConsent: true,
    survey: {
      respondent_name: 'Amina Pretendworth',
      age: 29,
      years_here: 5,
      main_work: 'beauty',
      sends_money: true,
      hardest: 'Load-shedding. When the power is off I cannot use the dryer, and the customer walks to another salon.',
      helps: 'My sister-in-law and the women in the salon. We lend each other small money without writing it down.',
    },
    interview: {
      notes: [
        { question: 'first_job', notes: 'Braided hair in her own kitchen; customers came through neighbours.' },
        {
          question: 'now',
          notes: "Rents one chair in a salon. Fridays and Saturdays bring most of the week's income.",
          followUp: { prompt: 'What happens when the power goes off?', notes: 'Switches to braiding by a solar lamp; loses the blow-dry customers.' },
        },
        { question: 'future', notes: 'Wants to train others. Already has a name for the salon.' },
      ],
      transcript: `Interviewer: How did you find your first way of earning money here?
Participant: In my kitchen. I braided the neighbour's daughter for a school photo, and the next week there were four mothers at my door.
Interviewer: How do you make a living now? Walk me through a normal week.
Participant: I rent a chair in a salon. Monday is quiet, I go to buy hair pieces. Friday and Saturday I stand for eleven hours. Those two days pay for the week.
Interviewer: What happens when the power goes off?
Participant: The dryers stop and some people just leave. So I bought a small solar lamp. I tell them, sit, I can braid in the dark. But I lose the others.
Interviewer: Who do you turn to when things are difficult?
Participant: The women there. When my child was sick they took my customers and gave me the money. Nobody wrote it down. Next month it was my turn to do it for someone.
Interviewer: Where do you see yourself in five years?
Participant: I want to teach. There are girls who can do this with their eyes closed, and nobody has told them it is a business.`,
    },
  },
  {
    daysAgo: 21,
    recordingConsent: true,
    survey: {
      respondent_name: 'Tendai Fictionari',
      age: 41,
      years_here: 14,
      main_work: 'driving',
      sends_money: true,
      hardest: 'Petrol. And the app takes its part before I have earned anything. Some weeks I drive six days to pay for the car.',
      helps: 'The drivers have a chat group. If one car breaks, the others share the trips. Write to drivers.list@example.com, I keep the list.',
    },
    interview: {
      notes: [
        { question: 'arrival', notes: 'Was a teacher before. Certificates were never recognised here.' },
        {
          question: 'now',
          notes: 'Drives for an app, six days a week. The car is rented by the week.',
          followUp: { prompt: 'What is left at the end of a week?', notes: 'In a bad week nothing. Keeps a notebook of every trip.' },
        },
        { question: 'networks', notes: "Drivers' chat group: shares trips, warns about dangerous streets." },
      ],
      transcript: `Interviewer: Tell me how you came to Cape Town.
Participant: I was a teacher, mathematics. When the school stopped paying us I came here. I brought my certificates in a plastic sleeve. They are still in the plastic sleeve.
Interviewer: How did you find your first way of earning money here?
Participant: Painting houses. Then night security. A man I guarded for had a car he wanted driven.
Interviewer: How do you make a living now?
Participant: I drive for the app. The car is not mine, I pay for it every Monday, before I have earned one cent. Then petrol. From Thursday I am working for my family.
Interviewer: What is left at the end of a week?
Participant: Some weeks nothing. I write every trip in a notebook, because a teacher cannot help it. So I know exactly how much nothing it is.
Interviewer: Who do you turn to when things are difficult?
Participant: The other drivers. We have a chat group. If a street is dangerous we say so. If one car is broken we give him our airport trips.
Interviewer: Where do you see yourself in five years?
Participant: In a classroom. Even if it is evening lessons for children, in a garage.`,
    },
  },
  {
    daysAgo: 18,
    recordingConsent: false,
    survey: {
      respondent_name: 'Grace Notarealname',
      age: 52,
      years_here: 22,
      main_work: 'employed',
      sends_money: false,
      hardest: 'I clean two houses far from each other. The taxi between them costs a third of what I earn that day.',
      helps: 'The church. There is a fund, but you must not be shy to ask.',
    },
  },
  {
    daysAgo: 16,
    recordingConsent: true,
    survey: {
      respondent_name: 'Kofi Imaginary',
      age: 26,
      years_here: 2,
      main_work: 'other',
      sends_money: true,
      hardest: 'Papers. Every job asks for the permit, and the appointment is always in three months.',
      helps: 'My roommates. We are four, we cook one pot. If one has no work, he cooks.',
    },
    interview: {
      notes: [
        { question: 'arrival', notes: 'Two years here. Still waiting for a permit renewal; mentioned it in almost every answer.' },
        { question: 'now', notes: 'Day work: gardens, moving furniture. Waits at a corner from six in the morning.' },
        {
          question: 'networks',
          notes: 'Four roommates share food and rent.',
          followUp: { prompt: 'Do you feel safe asking the authorities for help?', notes: 'Long silence. "I prefer to ask my roommate."' },
        },
      ],
      transcript: `Interviewer: Tell me how you came to Cape Town.
Participant: A friend told me there is work. There is work, but first they ask for the permit. My appointment was in March, then June, then they said come again.
Interviewer: How do you make a living now? Walk me through a normal week.
Participant: I stand at the corner at six. A car stops, they need two men for a garden, or to move a fridge. Some days no car stops. Then I walk home and I cook, that is our rule.
Interviewer: Who do you turn to when things are difficult?
Participant: We are four in the room. One pot. The one without work cooks, so nobody is ashamed.
Interviewer: Do you feel safe asking the authorities for help?
Participant: I prefer to ask my roommate.
Interviewer: Where do you see yourself in five years?
Participant: With the permit in my pocket. After that I can tell you the rest.`,
    },
  },
  {
    daysAgo: 12,
    recordingConsent: true,
    survey: {
      respondent_name: 'Blessing Inventedly',
      age: 38,
      years_here: 11,
      main_work: 'trading',
      sends_money: true,
      hardest: 'Rent for the shop and rent for the house in the same week. One of them is always late.',
      helps: 'The savings group, and suppliers who know me and let me pay after the weekend.',
    },
    interview: {
      notes: [
        { question: 'first_job', notes: 'Sold cooked food to building workers from a cooler box.' },
        {
          question: 'now',
          notes: 'Small food shop with two fridges. Power cuts spoil stock.',
          followUp: { prompt: 'How do the suppliers decide whom to trust?', notes: 'Time. "For eleven years I greet him."' },
        },
        { question: 'networks', notes: 'Runs a savings group of twelve women; has done so for six years.' },
      ],
      transcript: `Interviewer: How did you find your first way of earning money here?
Participant: With a cooler box. I cooked at night and sold rice to the builders at lunch. They paid on Fridays, so from Monday to Thursday I was the bank.
Interviewer: How do you make a living now?
Participant: I have the shop, two fridges. When the power is off for four hours I must choose which fridge to save. I lost a whole month of chicken once.
Interviewer: How do the suppliers decide whom to trust?
Participant: Time. For eleven years I greet him, I ask about his mother. Now he says, pay me after the weekend. You cannot borrow that from a bank.
Interviewer: Who do you turn to when things are difficult?
Participant: They turn to me! I keep the book for twelve women. In six years one person ran away with the money, and we all paid it back together, because the group must not die.
Interviewer: Where do you see yourself in five years?
Participant: A generator first. Then I will dream about the rest.`,
    },
  },
  {
    daysAgo: 8,
    recordingConsent: true,
    survey: {
      respondent_name: 'Samuel Placeholder',
      age: 45,
      years_here: 17,
      main_work: 'employed',
      sends_money: true,
      hardest: 'The contract is for three months, always three months. You cannot plan a school year with that.',
      helps: 'I repair phones in the evening. My wife sells clothes online. We have three small jobs, not one big one.',
    },
    interview: {
      notes: [
        { question: 'now', notes: 'Warehouse on three-month contracts, seventeen years in the city. Repairs phones at night.' },
        {
          question: 'future',
          notes: 'Wants his children to finish school here.',
          followUp: { prompt: 'What would change if the contract were permanent?', notes: 'Would sleep. Would stop the evening repairs.' },
        },
      ],
      transcript: `Interviewer: How do you make a living now? Walk me through a normal week.
Participant: The warehouse from seven to four. The contract is three months, and then three months. I have signed it, I think, twenty times. At night I repair phones on the kitchen table.
Interviewer: Who do you turn to when things are difficult?
Participant: My wife. She sells clothes online. We say: one job can be taken, three jobs cannot all be taken in one day.
Interviewer: Where do you see yourself in five years?
Participant: At my daughter's graduation. Everything else is a detail.
Interviewer: What would change if the contract were permanent?
Participant: I would sleep. I would tell the people, bring your phone tomorrow, I am sleeping.`,
    },
  },
  {
    daysAgo: 4,
    recordingConsent: false,
    survey: {
      respondent_name: 'Fatou Notaperson',
      age: 31,
      years_here: 6,
      main_work: 'beauty',
      sends_money: false,
      hardest: 'The salon owner raises the price of the chair whenever she sees that I am busy.',
      helps: 'The other women who rent chairs. We decided together what we will pay, and she listened.',
    },
  },
];
