import { describe, expect, it } from "vitest";
import {
  buildUciGravelPracticalDetails,
  parseUciGravelCalendar,
  parseUciGravelDate,
  parseUciGravelDetail,
} from "@/lib/catalog/uci-gravel-world-series";

const SAMPLE_CALENDAR = `
<div class="glz-event event-18">
  <a href="https://ucigravelworldseries.com/en/seven/">
    <div class="event-content">
      <div class="event-country">
        <img src="https://ucigravelworldseries.com/wp-content/plugins/glz-extensions//assets/images/countries/au.png">
        <span>AUS</span>
      </div>
      <div class="event-name"><h5>Seven</h5><span class="event-city">Nannup, WA</span></div>
    </div>
    <div class="event-date">Saturday 15 May 2027</div>
  </a>
</div>
<div class="glz-event event-19">
  <a href="https://ucigravelworldseries.com/en/hlinsko/">
    <div class="event-content">
      <div class="event-country">
        <img src="https://ucigravelworldseries.com/wp-content/plugins/glz-extensions//assets/images/countries/cz.png">
        <span>CZE</span>
      </div>
      <div class="event-name"><h5>Gravel Tour Hlinsko</h5><span class="event-city">Hlinsko</span></div>
    </div>
    <div class="event-date">Saturday 15 May 2027</div>
  </a>
</div>
`;

const SAMPLE_DETAIL = `
<html>
<head>
  <meta property="og:image" content="https://ucigravelworldseries.com/wp-content/uploads/sites/195/2026/11/hero.jpg" />
</head>
<body>
<main>
  <h1>Garda Trentino Gravel</h1>
  <img src="https://ucigravelworldseries.com/wp-content/uploads/sites/195/2026/11/Logo.png" />
  <img src="https://ucigravelworldseries.com/wp-content/uploads/sites/195/2026/11/hero.jpg" />
  <div class="event-stats">
    <div class="event-stat"><div><h6>Date</h6><span>Sunday 02.05.2027</span></div></div>
    <div class="event-stat"><div><h6>Distances</h6><span>80 - 120 km</span></div></div>
    <div class="event-stat"><div><h6>City</h6><span>Arco</span></div></div>
    <div class="event-stat"><div><h6>Country</h6><span>Italy</span></div></div>
  </div>
  <a href="https://www.bikefestivalriva.com/">Website</a>
  <a href="mailto:info@bikefestivalriva.com">Contact</a>
  <h2>Course</h2>
  <p>120 km with 2,340 m elevation gain for Elite Men and Women. 80 km with 1,651 m elevation gain for Men 60+.</p>
  <img src="https://ucigravelworldseries.com/wp-content/uploads/sites/195/2026/11/120km-course.jpg" />
</main>
</body>
</html>
`;

describe("uci-gravel-world-series", () => {
  it("parses English and dotted dates", () => {
    expect(parseUciGravelDate("Saturday 15 May 2027")).toEqual({ startDate: "2027-05-15", endDate: "2027-05-15" });
    expect(parseUciGravelDate("Sunday 02.05.2027")).toEqual({ startDate: "2027-05-02", endDate: "2027-05-02" });
    expect(parseUciGravelDate("15-16 May 2027")).toEqual({ startDate: "2027-05-15", endDate: "2027-05-16" });
  });

  it("filters calendar entries to tracked countries by default", () => {
    const tracked = parseUciGravelCalendar(SAMPLE_CALENDAR);
    expect(tracked).toHaveLength(1);
    expect(tracked[0]).toMatchObject({
      name: "Gravel Tour Hlinsko",
      city: "Hlinsko",
      countryCode: "CZ",
      startDate: "2027-05-15",
      detailUrl: "https://ucigravelworldseries.com/en/hlinsko/",
    });
    expect(parseUciGravelCalendar(SAMPLE_CALENDAR, { trackedOnly: false })).toHaveLength(2);
  });

  it("extracts detail metadata, media, routes and builds practical details", () => {
    const detail = parseUciGravelDetail(SAMPLE_DETAIL, "https://ucigravelworldseries.com/en/arco/");
    expect(detail.name).toBe("Garda Trentino Gravel");
    expect(detail.startDate).toBe("2027-05-02");
    expect(detail.countryCode).toBe("IT");
    expect(detail.websiteUrl).toBe("https://www.bikefestivalriva.com/");
    expect(detail.contactEmail).toBe("info@bikefestivalriva.com");
    expect(detail.heroImageUrl).toBe("https://ucigravelworldseries.com/wp-content/uploads/sites/195/2026/11/hero.jpg");
    expect(detail.logoUrl).toBe("https://ucigravelworldseries.com/wp-content/uploads/sites/195/2026/11/Logo.png");
    expect(detail.courseMapImages).toEqual(["https://ucigravelworldseries.com/wp-content/uploads/sites/195/2026/11/120km-course.jpg"]);
    expect(detail.routes).toHaveLength(2);
    expect(detail.routes[0]).toMatchObject({ distanceKm: 120, elevationM: 2340 });
    expect(detail.routes[1]).toMatchObject({ distanceKm: 80, elevationM: 1651 });

    const pd = buildUciGravelPracticalDetails(detail, 2027, "2026-12-19T09:00:00Z");
    expect(pd.organizer?.value.email).toBe("info@bikefestivalriva.com");
    expect(pd.routes?.value).toHaveLength(2);
    expect(pd.routes?.status).toBe("current");
  });
});
