const {
  validateSubmissionPackage,
} = require("../../src/domains/talent/services/validate-submission-package");
const { daysAgo, NOW } = require("./pits-product-harness");

const BASE_PROFILE = {
  first_name: "Alex",
  last_name: "River",
  city: "New York",
  date_of_birth: "1998-01-01",
  gender: "Female",
  height_cm: 175,
  bust_cm: 86,
  waist_cm: 61,
  hips_cm: 90,
  email: "alex@example.com",
  phone: "555-0100",
};

const ADULT_RIGHTS = {
  rights_status: "cleared",
  license_type: "owned",
  copyright_owner: "Alex River",
};

// Minor-path fixtures deliberately carry NO image-level rights metadata: the
// guardian-consent blockers are an account-level gate and must fire on profile
// state alone.
const MINOR_PACKAGE_IMAGES = [
  {
    id: "1",
    shot_type: "headshot",
    image_type: "digital",
    captured_at: daysAgo(10),
  },
  {
    id: "2",
    shot_type: "full_length",
    image_type: "digital",
    captured_at: daysAgo(10),
  },
];

describe("validateSubmissionPackage", () => {
  // Compare the harness's digital capture dates with that same reference day.
  beforeAll(() => { jest.useFakeTimers({ now: NOW }); });
  afterAll(() => { jest.useRealTimers(); });

  test("rejects portfolio-only book frames", () => {
    const result = validateSubmissionPackage(BASE_PROFILE, [
      {
        id: "1",
        shot_type: "headshot",
        image_type: "portfolio",
        ...ADULT_RIGHTS,
      },
      {
        id: "2",
        shot_type: "full_length",
        image_type: "portfolio",
        ...ADULT_RIGHTS,
      },
    ]);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.code === "missing_digital_headshot")).toBe(true);
    expect(result.errors.some((e) => e.code === "missing_digital_full_length")).toBe(true);
  });

  test("accepts clean digital core package", () => {
    const result = validateSubmissionPackage(BASE_PROFILE, [
      {
        id: "1",
        shot_type: "headshot",
        image_type: "digital",
        captured_at: daysAgo(10),
        ...ADULT_RIGHTS,
      },
      {
        id: "2",
        shot_type: "full_length",
        image_type: "digital",
        captured_at: daysAgo(10),
        ...ADULT_RIGHTS,
      },
    ]);
    expect(result.ok).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  test("rejects a minor package without verified account guardian consent", () => {
    const images = MINOR_PACKAGE_IMAGES;
    const profile = {
      ...BASE_PROFILE,
      date_of_birth: "2012-01-01",
    };

    const blocked = validateSubmissionPackage(profile, images, {
      agencyConsentGranted: true,
    });
    expect(blocked.ok).toBe(false);
    expect(
      blocked.errors.some(
        (error) => error.code === "minor_guardian_consent_required",
      ),
    ).toBe(true);
  });

  test("rejects a minor package without selected-agency authorization", () => {
    const images = MINOR_PACKAGE_IMAGES;
    const profile = {
      ...BASE_PROFILE,
      date_of_birth: "2012-01-01",
      guardian_consent_at: "2026-01-01T00:00:00.000Z",
    };

    const blocked = validateSubmissionPackage(profile, images);
    expect(blocked.ok).toBe(false);
    expect(
      blocked.errors.some(
        (error) => error.code === "guardian_agency_consent_required",
      ),
    ).toBe(true);

    const authorized = validateSubmissionPackage(profile, images, {
      agencyConsentGranted: true,
    });
    expect(
      authorized.errors.some(
        (error) => error.code === "guardian_agency_consent_required",
      ),
    ).toBe(false);
  });

  test("rejects stale digitals", () => {
    const result = validateSubmissionPackage(BASE_PROFILE, [
      {
        id: "1",
        shot_type: "headshot",
        image_type: "digital",
        captured_at: daysAgo(100),
        ...ADULT_RIGHTS,
      },
      {
        id: "2",
        shot_type: "full_length",
        image_type: "digital",
        captured_at: daysAgo(100),
        ...ADULT_RIGHTS,
      },
    ]);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.code === "stale_digitals")).toBe(true);
  });

  test("rejects untyped frames without image_type digital", () => {
    const result = validateSubmissionPackage(BASE_PROFILE, [
      { id: "1", shot_type: "headshot", rights_status: "cleared" },
      { id: "2", shot_type: "full_length", rights_status: "cleared" },
    ]);
    expect(result.ok).toBe(false);
  });

  test("accepts package images that carry no rights metadata", () => {
    const result = validateSubmissionPackage(BASE_PROFILE, [
      {
        id: "1",
        shot_type: "headshot",
        image_type: "digital",
        captured_at: daysAgo(10),
      },
      {
        id: "2",
        shot_type: "full_length",
        image_type: "digital",
        captured_at: daysAgo(10),
      },
    ]);
    expect(
      result.errors.some((e) => e.code === "missing_distribution_rights"),
    ).toBe(false);
    expect(result.ok).toBe(true);
  });

  test("rejects package images explicitly marked as denied", () => {
    const result = validateSubmissionPackage(BASE_PROFILE, [
      {
        id: "1",
        shot_type: "headshot",
        image_type: "digital",
        captured_at: daysAgo(10),
      },
      {
        id: "2",
        shot_type: "full_length",
        image_type: "digital",
        captured_at: daysAgo(10),
        rights_status: "denied",
      },
    ]);
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((e) => e.code === "missing_distribution_rights"),
    ).toBe(true);
  });
});
