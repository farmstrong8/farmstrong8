// Generates profile/stats.svg: a stats card with a "Last 30 days" sparkline
// and "Past year" and "Lifetime" columns.
//
// Usage: GITHUB_TOKEN=... node .github/scripts/stats-card.mjs <login> <output.svg>
//
// The token should be a classic PAT with `repo` and `read:user` scopes so that
// private contributions are counted. Lifetime numbers are the sum of every
// contribution year; "past year" is the rolling last 12 months.

import { writeFile } from "node:fs/promises";

const API_URL = "https://api.github.com/graphql";

const THEME = {
  background: "#f7f7f7",
  border: "#e4e2e2",
  text: "#000000",
  icon: "#f05237",
};

// GitHub Octicons (16px), the same set the other README cards use.
const ICONS = {
  commits:
    "M1.643 3.143L.427 1.927A.25.25 0 000 2.104V5.75c0 .138.112.25.25.25h3.646a.25.25 0 00.177-.427L2.715 4.215a6.5 6.5 0 11-1.18 4.458.75.75 0 10-1.493.154 8.001 8.001 0 101.6-5.684zM7.75 4a.75.75 0 01.75.75v2.992l2.028.812a.75.75 0 01-.557 1.392l-2.5-1A.75.75 0 017 8.25v-3.5A.75.75 0 017.75 4z",
  prs: "M7.177 3.073L9.573.677A.25.25 0 0110 .854v4.792a.25.25 0 01-.427.177L7.177 3.427a.25.25 0 010-.354zM3.75 2.5a.75.75 0 100 1.5.75.75 0 000-1.5zm-2.25.75a2.25 2.25 0 113 2.122v5.256a2.251 2.251 0 11-1.5 0V5.372A2.25 2.25 0 011.5 3.25zM11 2.5h-1V4h1a1 1 0 011 1v5.628a2.251 2.251 0 101.5 0V5A2.5 2.5 0 0011 2.5zm1 10.25a.75.75 0 111.5 0 .75.75 0 01-1.5 0zM3.75 12a.75.75 0 100 1.5.75.75 0 000-1.5z",
  merged:
    "M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218ZM4.25 13.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm8.5-4.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM5 3.25a.75.75 0 1 0 0 .005V3.25Z",
  reviews:
    "M8 2c1.981 0 3.671.992 4.933 2.078 1.27 1.091 2.187 2.345 2.637 3.023a1.62 1.62 0 0 1 0 1.798c-.45.678-1.367 1.932-2.637 3.023C11.67 13.008 9.981 14 8 14c-1.981 0-3.671-.992-4.933-2.078C1.797 10.83.88 9.576.43 8.898a1.62 1.62 0 0 1 0-1.798c.45-.677 1.367-1.931 2.637-3.022C4.33 2.992 6.019 2 8 2ZM1.679 7.932a.12.12 0 0 0 0 .136c.411.622 1.241 1.75 2.366 2.717C5.176 11.758 6.527 12.5 8 12.5c1.473 0 2.825-.742 3.955-1.715 1.124-.967 1.954-2.096 2.366-2.717a.12.12 0 0 0 0-.136c-.412-.621-1.242-1.75-2.366-2.717C10.824 4.242 9.473 3.5 8 3.5c-1.473 0-2.825.742-3.955 1.715-1.124.967-1.954 2.096-2.366 2.717ZM8 10a2 2 0 1 1-.001-3.999A2 2 0 0 1 8 10Z",
};

const LAYOUT = {
  width: 800,
  paddingX: 25,
  titleY: 35,
  headerY: 72,
  firstRowY: 102,
  rowHeight: 32,
  pastYearX: 610,
  lifetimeX: 765,
  bottomPadding: 22,
};

// "Last 30 days" sparkline: one bar per complete UTC day, ending yesterday
// (the workflow runs early in the UTC day, so today would always look empty).
const SPARKLINE = {
  days: 30,
  x: 262,
  barWidth: 5,
  barGap: 3,
  maxBarHeight: 20,
  minBarHeight: 3,
  emptyBarHeight: 2,
  baselineY: 3,
};

async function main() {
  const [login, outputPath] = process.argv.slice(2);
  const token = process.env.GITHUB_TOKEN;
  if (!login || !outputPath) throw new Error("Usage: stats-card.mjs <login> <output.svg>");
  if (!token) throw new Error("GITHUB_TOKEN is not set");

  const graphql = createClient(token);
  const now = new Date();
  const yearAgo = oneYearBefore(now);

  const profile = await fetchProfile(graphql, login, yearAgo, now);
  const lifetime = await fetchLifetime(graphql, login, profile.contributionYears, now);
  const daily = await fetchDaily(graphql, login, sparklineDays(now));

  const stats = {
    name: profile.name,
    rows: [
      {
        icon: "commits",
        label: "Commits",
        daily: daily.commits,
        pastYear: profile.pastYear.commits,
        lifetime: lifetime.commits,
      },
      { icon: "prs", label: "Pull requests opened", daily: daily.prsOpened, ...profile.prsOpened },
      { icon: "merged", label: "Pull requests merged", daily: daily.prsMerged, ...profile.prsMerged },
      {
        icon: "reviews",
        label: "Code reviews",
        daily: daily.reviews,
        pastYear: profile.pastYear.reviews,
        lifetime: lifetime.reviews,
      },
    ],
  };

  await writeFile(outputPath, renderCard(stats));
  console.log(`Wrote ${outputPath}`);
  console.table(stats.rows.map(toTableRow));
}

function createClient(token) {
  return async function graphql(query, variables) {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) throw new Error(`GitHub API returned ${response.status}: ${await response.text()}`);

    const body = await response.json();
    if (body.errors) throw new Error(`GitHub API errors: ${JSON.stringify(body.errors)}`);
    return body.data;
  };
}

// Commits and reviews come from the contributions calendar. Pull requests come
// from search, so "opened" and "merged" are always counted from the same source.
async function fetchProfile(graphql, login, from, to) {
  const query = `
    query ($login: String!, $from: DateTime!, $to: DateTime!,
           $openedPastYear: String!, $openedLifetime: String!,
           $mergedPastYear: String!, $mergedLifetime: String!) {
      user(login: $login) {
        name
        pastYear: contributionsCollection(from: $from, to: $to) {
          contributionYears
          totalCommitContributions
          totalPullRequestReviewContributions
        }
      }
      openedPastYear: search(query: $openedPastYear, type: ISSUE, first: 0) { issueCount }
      openedLifetime: search(query: $openedLifetime, type: ISSUE, first: 0) { issueCount }
      mergedPastYear: search(query: $mergedPastYear, type: ISSUE, first: 0) { issueCount }
      mergedLifetime: search(query: $mergedLifetime, type: ISSUE, first: 0) { issueCount }
    }`;
  const since = toDateString(from);
  const openedQuery = `is:pr author:${login}`;
  const mergedQuery = `is:pr is:merged author:${login}`;
  const data = await graphql(query, {
    login,
    from: from.toISOString(),
    to: to.toISOString(),
    openedPastYear: `${openedQuery} created:>=${since}`,
    openedLifetime: openedQuery,
    mergedPastYear: `${mergedQuery} merged:>=${since}`,
    mergedLifetime: mergedQuery,
  });
  if (!data.user) throw new Error(`GitHub user "${login}" not found`);

  return {
    name: data.user.name || login,
    contributionYears: data.user.pastYear.contributionYears,
    pastYear: toCounts(data.user.pastYear),
    prsOpened: { pastYear: data.openedPastYear.issueCount, lifetime: data.openedLifetime.issueCount },
    prsMerged: { pastYear: data.mergedPastYear.issueCount, lifetime: data.mergedLifetime.issueCount },
  };
}

// A contributions collection can span at most one year, so lifetime totals
// are one aliased collection per calendar year, summed.
async function fetchLifetime(graphql, login, years, now) {
  const collections = years.map((year) => yearCollectionField(year, now)).join("\n");
  const query = `query ($login: String!) { user(login: $login) { ${collections} } }`;
  const data = await graphql(query, { login });
  const yearly = Object.values(data.user).map(toCounts);
  return yearly.reduce(addCounts, { commits: 0, reviews: 0 });
}

function yearCollectionField(year, now) {
  const from = new Date(Date.UTC(year, 0, 1));
  const endOfYear = new Date(Date.UTC(year + 1, 0, 1) - 1000);
  const to = endOfYear < now ? endOfYear : now;
  return `y${year}: contributionsCollection(from: "${from.toISOString()}", to: "${to.toISOString()}") {
    totalCommitContributions
    totalPullRequestReviewContributions
  }`;
}

// Per-day counts for the sparkline, from the same sources as the totals:
// commits and reviews from contributions, pull requests from search.
async function fetchDaily(graphql, login, days) {
  const from = `${days[0]}T00:00:00Z`;
  const to = `${days[days.length - 1]}T23:59:59Z`;
  const range = `${days[0]}..${days[days.length - 1]}`;

  const [commits, reviews, opened, merged] = await Promise.all([
    fetchCommitDays(graphql, login, from, to),
    fetchReviewDays(graphql, login, from, to),
    fetchPullRequestDates(graphql, `is:pr author:${login} created:${range}`, "createdAt"),
    fetchPullRequestDates(graphql, `is:pr is:merged author:${login} merged:${range}`, "mergedAt"),
  ]);

  return {
    commits: countByDay(days, commits),
    reviews: countByDay(days, reviews),
    prsOpened: countByDay(days, opened.map(toSingleEntry)),
    prsMerged: countByDay(days, merged.map(toSingleEntry)),
  };
}

// One node per repository per day, so a 30-day window never needs a second page.
async function fetchCommitDays(graphql, login, from, to) {
  const query = `
    query ($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          commitContributionsByRepository(maxRepositories: 100) {
            contributions(first: 100) { nodes { occurredAt commitCount } }
          }
        }
      }
    }`;
  const data = await graphql(query, { login, from, to });
  const repositories = data.user.contributionsCollection.commitContributionsByRepository;
  return repositories.flatMap(repositoryCommitEntries);
}

function repositoryCommitEntries(repository) {
  return repository.contributions.nodes.map(toCommitEntry);
}

function toCommitEntry(node) {
  return { date: node.occurredAt, count: node.commitCount };
}

async function fetchReviewDays(graphql, login, from, to) {
  const query = `
    query ($login: String!, $from: DateTime!, $to: DateTime!, $after: String) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          pullRequestReviewContributions(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes { occurredAt }
          }
        }
      }
    }`;
  const nodes = await collectPages(async (after) => {
    const data = await graphql(query, { login, from, to, after });
    return data.user.contributionsCollection.pullRequestReviewContributions;
  });
  return nodes.map(toReviewEntry);
}

function toReviewEntry(node) {
  return { date: node.occurredAt, count: 1 };
}

async function fetchPullRequestDates(graphql, searchQuery, dateField) {
  const query = `
    query ($searchQuery: String!, $after: String) {
      search(query: $searchQuery, type: ISSUE, first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { ... on PullRequest { ${dateField} } }
      }
    }`;
  const nodes = await collectPages(async (after) => {
    const data = await graphql(query, { searchQuery, after });
    return data.search;
  });
  return nodes.map((node) => node[dateField]);
}

async function collectPages(fetchPage) {
  const nodes = [];
  let after = null;
  for (;;) {
    const page = await fetchPage(after);
    nodes.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return nodes;
    after = page.pageInfo.endCursor;
  }
}

function toSingleEntry(date) {
  return { date, count: 1 };
}

function countByDay(days, entries) {
  const counts = new Map(days.map((day) => [day, 0]));
  for (const entry of entries) {
    const day = entry.date.slice(0, 10);
    if (counts.has(day)) counts.set(day, counts.get(day) + entry.count);
  }
  return days.map((day) => counts.get(day));
}

// The last SPARKLINE.days complete UTC days, oldest first, as "YYYY-MM-DD".
function sparklineDays(now) {
  const startOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dayMs = 24 * 60 * 60 * 1000;
  return Array.from({ length: SPARKLINE.days }, (_, index) => {
    const daysAgo = SPARKLINE.days - index;
    return toDateString(new Date(startOfToday - daysAgo * dayMs));
  });
}

function toCounts(collection) {
  return {
    commits: collection.totalCommitContributions,
    reviews: collection.totalPullRequestReviewContributions,
  };
}

function addCounts(total, counts) {
  return {
    commits: total.commits + counts.commits,
    reviews: total.reviews + counts.reviews,
  };
}

function oneYearBefore(date) {
  const result = new Date(date);
  result.setUTCFullYear(result.getUTCFullYear() - 1);
  return result;
}

function toDateString(date) {
  return date.toISOString().slice(0, 10);
}

function toTableRow(row) {
  return { stat: row.label, last30Days: row.daily.reduce(sum, 0), pastYear: row.pastYear, lifetime: row.lifetime };
}

function formatNumber(value) {
  return value.toLocaleString("en-US");
}

function escapeXml(text) {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

// Each row is scaled to its own busiest day, so quieter stats still show their
// shape. A square-root scale keeps one huge day from flattening the rest.
function barHeight(count, busiestDay) {
  if (count === 0) return SPARKLINE.emptyBarHeight;
  const scaled = Math.sqrt(count / busiestDay) * SPARKLINE.maxBarHeight;
  return Math.max(SPARKLINE.minBarHeight, Math.round(scaled));
}

function renderSparkline(daily) {
  const busiestDay = Math.max(...daily);
  const step = SPARKLINE.barWidth + SPARKLINE.barGap;
  const left = SPARKLINE.x - LAYOUT.paddingX;
  return daily
    .map((count, index) => {
      const height = barHeight(count, busiestDay);
      const barClass = count === 0 ? "bar empty" : "bar";
      return `<rect class="${barClass}" x="${left + index * step}" y="${SPARKLINE.baselineY - height}" width="${SPARKLINE.barWidth}" height="${height}" rx="1"/>`;
    })
    .join("");
}

function renderRow(row, index) {
  const y = LAYOUT.firstRowY + index * LAYOUT.rowHeight;
  const delay = 300 + index * 120;
  return `
    <g class="row" style="animation-delay: ${delay}ms" transform="translate(${LAYOUT.paddingX}, ${y})">
      <svg class="icon" x="0" y="-12.5" viewBox="0 0 16 16" width="16" height="16">
        <path fill-rule="evenodd" d="${ICONS[row.icon]}"/>
      </svg>
      <text class="label" x="25" y="0">${escapeXml(row.label)}</text>
      ${renderSparkline(row.daily)}
      <text class="value" x="${LAYOUT.pastYearX - LAYOUT.paddingX}" y="0">${formatNumber(row.pastYear)}</text>
      <text class="value" x="${LAYOUT.lifetimeX - LAYOUT.paddingX}" y="0">${formatNumber(row.lifetime)}</text>
    </g>`;
}

function renderDescription(rows) {
  return rows
    .map(describeRow)
    .join("; ");
}

function describeRow(row) {
  const lastThirtyDays = row.daily.reduce(sum, 0);
  return `${row.label}: ${formatNumber(lastThirtyDays)} last 30 days, ${formatNumber(row.pastYear)} past year, ${formatNumber(row.lifetime)} lifetime`;
}

function sum(total, value) {
  return total + value;
}

function renderCard({ name, rows }) {
  const title = `${name}'s GitHub Stats`;
  const lastRowY = LAYOUT.firstRowY + (rows.length - 1) * LAYOUT.rowHeight;
  const height = lastRowY + LAYOUT.bottomPadding + 8;
  const dividerY = LAYOUT.headerY + 10;

  return `<svg width="${LAYOUT.width}" height="${height}" viewBox="0 0 ${LAYOUT.width} ${height}" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="titleId descId">
  <title id="titleId">${escapeXml(title)}</title>
  <desc id="descId">${escapeXml(renderDescription(rows))}</desc>
  <style>
    .header { font: 600 18px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${THEME.text}; }
    .column { font: 600 12px 'Segoe UI', Ubuntu, Sans-Serif; fill: ${THEME.text}; opacity: 0.55; text-anchor: end; letter-spacing: 0.06em; text-transform: uppercase; }
    .label { font: 600 14px 'Segoe UI', Ubuntu, "Helvetica Neue", Sans-Serif; fill: ${THEME.text}; }
    .value { font: 700 15px 'Segoe UI', Ubuntu, "Helvetica Neue", Sans-Serif; fill: ${THEME.text}; text-anchor: end; font-variant-numeric: tabular-nums; }
    .column-start { text-anchor: start; }
    .icon { fill: ${THEME.icon}; }
    .bar { fill: ${THEME.icon}; opacity: 0.85; }
    .bar.empty { fill: ${THEME.text}; opacity: 0.12; }
    .divider { stroke: ${THEME.text}; stroke-opacity: 0.1; }
    .row { opacity: 0; animation: fadeIn 0.3s ease-in-out forwards; }
    @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
    @supports (-moz-appearance: auto) {
      .header { font-size: 15.5px; }
      .label { font-size: 12px; }
    }
  </style>
  <rect x="0.5" y="0.5" rx="20" width="${LAYOUT.width - 1}" height="${height - 1}" fill="${THEME.background}" stroke="${THEME.border}"/>
  <text class="header" x="${LAYOUT.paddingX}" y="${LAYOUT.titleY}">${escapeXml(title)}</text>
  <text class="column column-start" x="${SPARKLINE.x}" y="${LAYOUT.headerY}">Last 30 days</text>
  <text class="column" x="${LAYOUT.pastYearX}" y="${LAYOUT.headerY}">Past year</text>
  <text class="column" x="${LAYOUT.lifetimeX}" y="${LAYOUT.headerY}">Lifetime</text>
  <line class="divider" x1="${LAYOUT.paddingX}" x2="${LAYOUT.width - LAYOUT.paddingX}" y1="${dividerY}" y2="${dividerY}"/>
  ${rows.map(renderRow).join("")}
</svg>
`;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
