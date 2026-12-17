import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Link,
  SectionMessage,
  Text,
  useProductContext,
} from '@forge/react';
import { requestJira } from '@forge/bridge';

const conditionAliases = [
  [
    /^(?:the |a )?(?:user's )?session (?:expires|has expired|is expired)$/,
    'a session expires',
  ],
  [
    /^(?:the |a )?request (?:times out|has timed out|exceeds its timeout)$/,
    'a request times out',
  ],
  [
    /^(?:the |a )?rate limit (?:is exceeded|has been exceeded)$/,
    'the rate limit is exceeded',
  ],
];

async function getTicket(key) {
  const response = await requestJira(
    `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,description,issuelinks`
  );

  if (!response.ok) {
    throw new Error(`Could not read ${key} (HTTP ${response.status}).`);
  }

  return response.json();
}

function descriptionText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text;
  if (node.type === 'hardBreak') return '\n';

  const text = (node.content ?? []).map(descriptionText).join('');
  return node.type === 'paragraph' ? `${text}\n` : text;
}

function readStatusRules(ticket) {
  const statusByCondition = new Map();
  const description = descriptionText(ticket.fields.description);
  const rules = description.matchAll(
    /(?:^|[.!?]\s+|\n)\s*(?:when|if|after)\s+([^,.\n]+),\s*([^.!?\n]+)/gi
  );

  for (const [, condition, action] of rules) {
    const statusMatches = [...action.matchAll(/\bHTTP\s+([1-5]\d{2})\b/gi)];
    const codes = [...new Set(statusMatches.map((match) => match[1]))];
    if (codes.length === 0) continue;

    const wording = condition.trim().toLowerCase()
      .replace(/[‘’]/g, "'")
      .replace(/\s+/g, ' ');
    const alias = conditionAliases.find(([pattern]) => pattern.test(wording));
    const normalizedCondition = alias?.[1] ?? wording;
    const previous = statusByCondition.get(normalizedCondition);

    if (codes.length > 1 || previous === null || (previous && previous.code !== codes[0])) {
      statusByCondition.set(normalizedCondition, null);
      continue;
    }

    if (previous) continue;

    statusByCondition.set(normalizedCondition, {
      code: codes[0],
      apiReturns: /^(?:the\s+)?(?:api|backend|server)\s+returns?\s+HTTP\s+[1-5]\d{2}\b/i.test(action),
      redirectsToLoginOnly: /^redirect\s+to\s+(?:the\s+)?login\s+only\s+(?:if|when)\b/i.test(action),
    });
  }

  return statusByCondition;
}

function compareStatusRules(current, linkedTickets) {
  if (!current) return [];

  const currentRules = readStatusRules(current);
  const comparisons = [];

  for (const ticket of linkedTickets) {
    for (const [condition, linkedRule] of readStatusRules(ticket)) {
      const currentRule = currentRules.get(condition);

      if (currentRule && linkedRule) {
        comparisons.push({ key: ticket.key, condition, currentRule, linkedRule });
      }
    }
  }

  return comparisons;
}

function explainImpact(first, second) {
  const [api, frontend] = first.apiReturns ? [first, second] : [second, first];

  if (api.apiReturns && frontend.redirectsToLoginOnly) {
    return `If the API returns HTTP ${api.code}, the frontend will miss the login redirect because it waits for HTTP ${frontend.code}.`;
  }

  return 'The linked work could handle the same event differently.';
}

function App() {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const [checkRun, setCheckRun] = useState(0);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!issueKey) return;

    let active = true;

    getTicket(issueKey)
      .then(async (current) => {
        const linkedKeys = (current.fields.issuelinks ?? [])
          .map((link) => (link.inwardIssue ?? link.outwardIssue)?.key)
          .filter(Boolean);

        const linked = await Promise.all([...new Set(linkedKeys)].map(getTicket));

        if (active) {
          setResult({ issueKey, checkRun, tickets: [current, ...linked] });
        }
      })
      .catch((failure) => {
        if (active) {
          setResult({ issueKey, checkRun, error: failure.message });
        }
      });

    return () => {
      active = false;
    };
  }, [issueKey, checkRun]);

  const finished = result?.issueKey === issueKey && result?.checkRun === checkRun;
  const tickets = finished ? result.tickets ?? [] : [];
  const [current, ...linked] = tickets;

  const comparisons = compareStatusRules(current, linked);
  const checkedTicketCount = new Set(comparisons.map(({ key }) => key)).size;
  const mismatches = comparisons.filter(
    ({ currentRule, linkedRule }) => currentRule.code !== linkedRule.code
  );

  return (
    <>
      <Heading size="medium">Handoff Check</Heading>

      <Button
        isDisabled={!finished}
        onClick={() => setCheckRun((run) => run + 1)}
      >
        Recheck tickets
      </Button>

      {!finished && <Text>Reading Jira tickets…</Text>}
      {finished && result.error && <Text>{result.error}</Text>}

      {tickets.length === 1 && <Text>No linked tickets found.</Text>}

      {linked.length > 0 && comparisons.length === 0 && (
        <Text>No comparable HTTP status rules found in the linked tickets.</Text>
      )}

      {comparisons.length > 0 && mismatches.length === 0 && (
        <Text>
          No mismatch found in {comparisons.length} comparable HTTP{' '}
          {comparisons.length === 1 ? 'rule' : 'rules'} across{' '}
          {checkedTicketCount} of {linked.length} linked tickets.
        </Text>
      )}

      {mismatches.map(({ key, condition, currentRule, linkedRule }) => (
        <SectionMessage
          key={`${key}:${condition}`}
          title="Possible HTTP status mismatch"
          appearance="warning"
        >
          <>
            <Text>
              <Link href={`/browse/${encodeURIComponent(current.key)}`}>
                {current.key}
              </Link>{' '}
              specifies HTTP {currentRule.code}, while{' '}
              <Link href={`/browse/${encodeURIComponent(key)}`}>{key}</Link>{' '}
              specifies HTTP {linkedRule.code} when {condition}.
            </Text>

            <Text>{explainImpact(currentRule, linkedRule)}</Text>

            <Text>
              Confirm the intended status code, update the relevant ticket,
              then select Recheck tickets.
            </Text>
          </>
        </SectionMessage>
      ))}

      {tickets.map((ticket) => (
        <React.Fragment key={ticket.key}>
          <Heading size="small">
            {ticket.key} · {ticket.fields.summary}
          </Heading>
          <Text>
            {descriptionText(ticket.fields.description).trim() || 'No description.'}
          </Text>
        </React.Fragment>
      ))}
    </>
  );
}

ForgeReconciler.render(<App />);