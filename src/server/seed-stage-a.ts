import type { PrismaClient, Role } from "../generated/prisma/client";
import { hashPassword } from "./auth";
import { DEMO_CLOCK_SETTING_KEY, type DemoClockSetting } from "./clock";
import { normalizeEmail, normalizePhone } from "./domain/normalize";

export const STAGE_A_FROZEN_AT = "2026-01-15T12:00:00.000Z";

export const STAGE_A_DEMO_CLOCK: DemoClockSetting = {
  mode: "frozen",
  frozenAt: STAGE_A_FROZEN_AT,
};

export interface DemoUserSeed {
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  password: string;
}

export const STAGE_A_DEMO_USERS: readonly DemoUserSeed[] = [
  {
    name: "Demo Intake",
    email: "intake@service-demo.example",
    role: "INTAKE",
    isActive: true,
    password: "IntakeDemo@2026!",
  },
  {
    name: "Demo Coordinator",
    email: "coordinator@service-demo.example",
    role: "COORDINATOR",
    isActive: true,
    password: "CoordDemo@2026!",
  },
  {
    name: "Demo Technician 1",
    email: "technician1@service-demo.example",
    role: "TECHNICIAN",
    isActive: true,
    password: "TechOneDemo@2026!",
  },
  {
    name: "Demo Technician 2",
    email: "technician2@service-demo.example",
    role: "TECHNICIAN",
    isActive: true,
    password: "TechTwoDemo@2026!",
  },
  {
    name: "Demo Technician Inactive",
    email: "inactive.tech@service-demo.example",
    role: "TECHNICIAN",
    isActive: false,
    password: "InactiveDemo@2026!",
  },
];

export interface DemoContactSeed {
  name: string;
  email: string;
  phone: string;
}

export interface DemoLocationSeed {
  label: string;
  address: string;
  contacts: readonly DemoContactSeed[];
}

export interface DemoCustomerSeed {
  name: string;
  email: string;
  phone: string;
  locations: readonly DemoLocationSeed[];
}

export const STAGE_A_CUSTOMERS: readonly DemoCustomerSeed[] = [
  {
    name: "Serendib Textiles Ltd",
    email: "operations@serendib-textiles.example",
    phone: "011-269-4100",
    locations: [
      {
        label: "Colombo Head Office",
        address: "142 Galle Road, Colombo 03",
        contacts: [
          {
            name: "Ruwan Jayawardena",
            email: "ruwan.j@serendib-textiles.example",
            phone: "077-410-2201",
          },
        ],
      },
      {
        label: "Biyagama Plant",
        address: "Lot 18, Export Processing Zone, Biyagama",
        contacts: [
          {
            name: "Malini Fernando",
            email: "malini.f@serendib-textiles.example",
            phone: "071-410-2202",
          },
        ],
      },
    ],
  },
  {
    name: "Ceylon Cold Logistics (Pvt) Ltd",
    email: "dispatch@ceylon-cold.example",
    phone: "011-285-7200",
    locations: [
      {
        label: "Peliyagoda Hub",
        address: "88 Negombo Road, Peliyagoda",
        contacts: [
          {
            name: "Suresh Wickramasinghe",
            email: "suresh.w@ceylon-cold.example",
            phone: "076-520-3301",
          },
        ],
      },
    ],
  },
  {
    name: "Lanka Harbor Marine Services",
    email: "service@lankaharbor.example",
    phone: "+94 91 224 8300",
    locations: [
      {
        label: "Galle Dockyard",
        address: "25 Port Access Road, Galle",
        contacts: [
          {
            name: "Tharindu Silva",
            email: "tharindu.s@lankaharbor.example",
            phone: "077-630-4401",
          },
        ],
      },
    ],
  },
];

export interface StageASeedSummary {
  usersCreated: number;
  usersExisting: number;
  customersCreated: number;
  customersExisting: number;
  locationsCreated: number;
  locationsExisting: number;
  contactsCreated: number;
  contactsExisting: number;
  demoClockFrozenAt: string;
}

export async function seedStageA(
  prisma: PrismaClient,
  options: { defaultPhoneRegion?: string } = {},
): Promise<StageASeedSummary> {
  const region = options.defaultPhoneRegion ?? "LK";
  const seedTimestamp = new Date(STAGE_A_FROZEN_AT);

  // Pre-normalize all customer and contact data before opening the transaction.
  const preparedCustomers = STAGE_A_CUSTOMERS.map((cust) => {
    const email = normalizeEmail(cust.email);
    const phone = normalizePhone(cust.phone, { region });
    const locations = cust.locations.map((loc) => ({
      label: loc.label.trim(),
      address: loc.address.trim(),
      contacts: loc.contacts.map((contact) => {
        const contactEmail = normalizeEmail(contact.email);
        const contactPhone = normalizePhone(contact.phone, { region });
        return {
          name: contact.name.trim(),
          email: contactEmail.original,
          emailNormalized: contactEmail.normalized,
          phone: contactPhone.original,
          phoneNormalized: contactPhone.normalized,
        };
      }),
    }));

    return {
      name: cust.name.trim(),
      email: email.original,
      emailNormalized: email.normalized,
      phone: phone.original,
      phoneNormalized: phone.normalized,
      locations,
    };
  });

  return prisma.$transaction(
    async (tx) => {
      let usersCreated = 0;
      let usersExisting = 0;
      let customersCreated = 0;
      let customersExisting = 0;
      let locationsCreated = 0;
      let locationsExisting = 0;
      let contactsCreated = 0;
      let contactsExisting = 0;

      // 1. Users (idempotent by lowercase email; passwordHash written only on create)
      for (const userDef of STAGE_A_DEMO_USERS) {
        const normalizedUserEmail = userDef.email.trim().toLowerCase();
        const existingUser = await tx.user.findUnique({
          where: { email: normalizedUserEmail },
          select: { id: true },
        });

        if (existingUser) {
          await tx.user.update({
            where: { id: existingUser.id },
            data: {
              name: userDef.name,
              role: userDef.role,
              isActive: userDef.isActive,
            },
          });
          usersExisting += 1;
        } else {
          const passwordHash = await hashPassword(userDef.password);
          await tx.user.create({
            data: {
              name: userDef.name,
              email: normalizedUserEmail,
              passwordHash,
              role: userDef.role,
              isActive: userDef.isActive,
            },
          });
          usersCreated += 1;
        }
      }

      // 2. Customers, Locations, Contacts (sequence nextval only on new customer creation)
      for (const cust of preparedCustomers) {
        const existingCustomer = await tx.customer.findFirst({
          where: { emailNormalized: cust.emailNormalized },
          select: { id: true },
        });

        let customerId: string;
        if (existingCustomer) {
          customerId = existingCustomer.id;
          customersExisting += 1;
        } else {
          const seqRows = await tx.$queryRaw<
            Array<{ val: bigint | number | string }>
          >`SELECT nextval('customer_reference_seq') AS val`;
          const reference = `CUST-${String(BigInt(seqRows[0].val)).padStart(6, "0")}`;

          const createdCustomer = await tx.customer.create({
            data: {
              reference,
              name: cust.name,
              email: cust.email,
              emailNormalized: cust.emailNormalized,
              phone: cust.phone,
              phoneNormalized: cust.phoneNormalized,
              status: "ACTIVE",
              createdAt: seedTimestamp,
            },
            select: { id: true },
          });
          customerId = createdCustomer.id;
          customersCreated += 1;
        }

        for (const loc of cust.locations) {
          const existingLocation = await tx.serviceLocation.findFirst({
            where: { customerId, label: loc.label },
            select: { id: true },
          });

          let locationId: string;
          if (existingLocation) {
            locationId = existingLocation.id;
            locationsExisting += 1;
          } else {
            const createdLocation = await tx.serviceLocation.create({
              data: {
                customerId,
                label: loc.label,
                address: loc.address,
              },
              select: { id: true },
            });
            locationId = createdLocation.id;
            locationsCreated += 1;
          }

          for (const contact of loc.contacts) {
            const existingContact = await tx.contact.findFirst({
              where: { locationId, name: contact.name },
              select: { id: true },
            });

            if (existingContact) {
              contactsExisting += 1;
            } else {
              await tx.contact.create({
                data: {
                  locationId,
                  name: contact.name,
                  email: contact.email,
                  emailNormalized: contact.emailNormalized,
                  phone: contact.phone,
                  phoneNormalized: contact.phoneNormalized,
                },
              });
              contactsCreated += 1;
            }
          }
        }
      }

      // 3. Demo clock AppSetting
      await tx.appSetting.upsert({
        where: { key: DEMO_CLOCK_SETTING_KEY },
        create: {
          key: DEMO_CLOCK_SETTING_KEY,
          value: JSON.stringify(STAGE_A_DEMO_CLOCK),
        },
        update: {
          value: JSON.stringify(STAGE_A_DEMO_CLOCK),
        },
      });

      return {
        usersCreated,
        usersExisting,
        customersCreated,
        customersExisting,
        locationsCreated,
        locationsExisting,
        contactsCreated,
        contactsExisting,
        demoClockFrozenAt: STAGE_A_FROZEN_AT,
      };
    },
    { maxWait: 10000, timeout: 30000 },
  );
}
