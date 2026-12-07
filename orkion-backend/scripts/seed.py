"""
Minimal seed script for ORKION Phase 1 demo.
Idempotent â€” safe to run multiple times.
"""
import asyncio
import sys
import os
from datetime import date, timedelta, time

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine, async_sessionmaker

from app.core.config import settings
from app.core.security import hash_password
from app.models.tenant import Tenant
from app.models.store import Store
from app.models.staff import StaffUser, StaffRole
from app.models.owner import OwnerAccount, Customer, PreferredChannel
from app.models.vehicle import VehicleModel, Vehicle, Deal, FuelType, Transmission, OwnershipStage
from app.models.service import RepairOrder, WorkshopSlot, RepairOrderStatus, ServiceType
from app.models.document import Document, DocType

engine = create_async_engine(settings.DATABASE_URL, echo=False)
Session = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

TODAY = date.today()


async def get_or_create(session: AsyncSession, model, filter_by: dict, defaults: dict):
    stmt = select(model).filter_by(**filter_by)
    result = await session.execute(stmt)
    obj = result.scalar_one_or_none()
    if obj:
        return obj, False
    obj = model(**{**filter_by, **defaults})
    session.add(obj)
    await session.flush()
    return obj, True


async def seed():
    async with Session() as session:
        print("Seeding tenants...")

        t1, _ = await get_or_create(
            session, Tenant,
            {"slug": "prestige-auto"},
            {"name": "Prestige Auto Group", "settings_json": {"weekly_message_limit": 3}},
        )
        t2, _ = await get_or_create(
            session, Tenant,
            {"slug": "metro-motors"},
            {"name": "Metro Motors", "settings_json": {"weekly_message_limit": 2}},
        )

        print("Seeding stores...")
        s1, _ = await get_or_create(
            session, Store,
            {"tenant_id": t1.id, "name": "Prestige Auto Delhi"},
            {"address": "12 Connaught Place, New Delhi 110001", "city": "New Delhi"},
        )
        s2, _ = await get_or_create(
            session, Store,
            {"tenant_id": t1.id, "name": "Prestige Auto Mumbai"},
            {"address": "45 Linking Road, Bandra, Mumbai 400050", "city": "Mumbai"},
        )
        s3, _ = await get_or_create(
            session, Store,
            {"tenant_id": t2.id, "name": "Metro Motors Bangalore"},
            {"address": "78 MG Road, Bangalore 560001", "city": "Bangalore"},
        )

        print("Seeding staff users...")
        STAFF = [
            ("Rahul Sharma", "rahul.sharma@prestige.in", StaffRole.dealer_admin, t1.id, s1.id),
            ("Ravi Kumar", "ravi.kumar@prestige.in", StaffRole.salesperson, t1.id, s1.id),
            ("Anjali Singh", "anjali.singh@prestige.in", StaffRole.service_advisor, t1.id, s1.id),
            # The spec names five roles. These two were missing, so nobody
            # could sign in and land on the call queue or the cases board.
            ("Sameer Khan", "sameer.khan@prestige.in", StaffRole.bdc_agent, t1.id, s1.id),
            ("Kiran Rao", "kiran.rao@prestige.in", StaffRole.service_manager, t1.id, s1.id),
            ("Priya Desai", "priya.desai@prestige.in", StaffRole.dealer_admin, t1.id, s2.id),
            ("Suresh Nair", "suresh.nair@prestige.in", StaffRole.salesperson, t1.id, s2.id),
            ("Meena Pillai", "meena.pillai@prestige.in", StaffRole.service_advisor, t1.id, s2.id),
            ("Girish Nair", "girish.nair@metro.in", StaffRole.dealer_admin, t2.id, s3.id),
            ("Pooja Rao", "pooja.rao@metro.in", StaffRole.salesperson, t2.id, s3.id),
            ("Arun Kumar", "arun.kumar@metro.in", StaffRole.service_advisor, t2.id, s3.id),
            ("Deepa Krishnan", "deepa.krishnan@prestige.in", StaffRole.service_advisor, t1.id, s1.id),
            ("Vinod Sharma", "vinod.sharma@prestige.in", StaffRole.salesperson, t1.id, s1.id),
            ("Kavita Joshi", "kavita.joshi@prestige.in", StaffRole.service_advisor, t1.id, s2.id),
            ("Ramesh Gupta", "ramesh.gupta@metro.in", StaffRole.service_advisor, t2.id, s3.id),
            ("Sunita Patel", "sunita.patel@metro.in", StaffRole.salesperson, t2.id, s3.id),
            ("Ashok Verma", "ashok.verma@prestige.in", StaffRole.salesperson, t1.id, s1.id),
            ("Nita Shah", "nita.shah@prestige.in", StaffRole.service_advisor, t1.id, s1.id),
            ("Prakash Rao", "prakash.rao@metro.in", StaffRole.dealer_admin, t2.id, s3.id),
            ("Lalitha Devi", "lalitha.devi@metro.in", StaffRole.service_advisor, t2.id, s3.id),
        ]
        staff_map = {}
        for full_name, email, role, tenant_id, store_id in STAFF:
            staff, _ = await get_or_create(
                session, StaffUser,
                {"email": email},
                {
                    "hashed_password": hash_password("Orkion@123"),
                    "full_name": full_name,
                    "role": role,
                    "tenant_id": tenant_id,
                    "store_id": store_id,
                    "is_active": True,
                },
            )
            staff_map[email] = staff

        print("Seeding vehicle models...")
        MODELS = [
            ("Hyundai", "Creta", "2023", FuelType.petrol, Transmission.automatic, 1150000),
            ("Maruti Suzuki", "Swift", "2023", FuelType.petrol, Transmission.manual, 650000),
            ("Tata", "Nexon", "2022", FuelType.petrol, Transmission.manual, 820000),
            ("Honda", "City", "2022", FuelType.petrol, Transmission.automatic, 1200000),
            ("Hyundai", "i20", "2021", FuelType.petrol, Transmission.manual, 720000),
            ("Maruti Suzuki", "Baleno", "2023", FuelType.petrol, Transmission.automatic, 780000),
            ("Kia", "Seltos", "2023", FuelType.petrol, Transmission.automatic, 1050000),
            ("Tata", "Altroz", "2022", FuelType.petrol, Transmission.manual, 680000),
        ]
        vm_map = {}
        for make, model_name, year, fuel, trans, price in MODELS:
            vm, _ = await get_or_create(
                session, VehicleModel,
                {"make": make, "model": model_name, "year": int(year)},
                {
                    "fuel_type": fuel,
                    "transmission": trans,
                },
            )
            vm_map[f"{make}:{model_name}:{year}"] = vm

        print("Seeding owner accounts...")
        oa_a, _ = await get_or_create(
            session, OwnerAccount,
            {"email": "arjun.sharma@demo.in"},
            {
                "hashed_password": hash_password("Demo@1234"),
                "full_name": "Arjun Sharma",
                "phone": "+919876543210",
            },
        )
        cust_a, _ = await get_or_create(
            session, Customer,
            {"owner_account_id": oa_a.id, "tenant_id": t1.id},
            {
                "preferred_channel": PreferredChannel.whatsapp,
                "preferred_language": "hi",
                "marketing_consent": True,
                "service_consent": True,
            },
        )

        oa_b, _ = await get_or_create(
            session, OwnerAccount,
            {"email": "priya.mehta@demo.in"},
            {
                "hashed_password": hash_password("Demo@1234"),
                "full_name": "Priya Mehta",
                "phone": "+919876543211",
            },
        )
        cust_b, _ = await get_or_create(
            session, Customer,
            {"owner_account_id": oa_b.id, "tenant_id": t1.id},
            {
                "preferred_channel": PreferredChannel.email,
                "preferred_language": "en",
                "marketing_consent": True,
                "service_consent": True,
            },
        )

        # 10 more owners
        OTHER_OWNERS = [
            ("Rajan Verma", "rajan.verma@demo.in", "+919000000001", PreferredChannel.email),
            ("Sunita Reddy", "sunita.reddy@demo.in", "+919000000002", PreferredChannel.sms),
            ("Mohit Jain", "mohit.jain@demo.in", "+919000000003", PreferredChannel.whatsapp),
            ("Kavitha Nair", "kavitha.nair@demo.in", "+919000000004", PreferredChannel.email),
            ("Deepesh Rao", "deepesh.rao@demo.in", "+919000000005", PreferredChannel.whatsapp),
            ("Aarti Kapoor", "aarti.kapoor@demo.in", "+919000000006", PreferredChannel.email),
            ("Sanjay Mishra", "sanjay.mishra@demo.in", "+919000000007", PreferredChannel.sms),
            ("Nandini Pillai", "nandini.pillai@demo.in", "+919000000008", PreferredChannel.email),
            ("Vikas Chandra", "vikas.chandra@demo.in", "+919000000009", PreferredChannel.whatsapp),
            ("Leena Shah", "leena.shah@demo.in", "+919000000010", PreferredChannel.email),
        ]
        other_customers = []
        for name, email, phone, channel in OTHER_OWNERS:
            oa, _ = await get_or_create(
                session, OwnerAccount,
                {"email": email},
                {"hashed_password": hash_password("Demo@1234"), "full_name": name, "phone": phone},
            )
            cust, _ = await get_or_create(
                session, Customer,
                {"owner_account_id": oa.id, "tenant_id": t1.id},
                {"preferred_channel": channel, "marketing_consent": True, "service_consent": True},
            )
            other_customers.append(cust)

        print("Seeding vehicles...")

        vm_creta = vm_map["Hyundai:Creta:2023"]
        vm_swift = vm_map["Maruti Suzuki:Swift:2023"]

        # The pitch is two owners who bought the same car on the same day and
        # whose journeys then diverge on how they drive. The demo has to be
        # that, or every difference ORKION shows can be put down to the cars:
        # same model, same delivery day, same warranty terms. Arjun's loan is
        # what lets the trade-in equity window fire for anybody at all.
        delivery_a = TODAY - timedelta(days=490)
        v_a, _ = await get_or_create(
            session, Vehicle,
            {"vin": "MALA241BSPM123456"},
            {
                "tenant_id": t1.id,
                "customer_id": cust_a.id,
                "vehicle_model_id": vm_swift.id,
                "reg_number": "DL 01 AB 1234",
                "color": "Fiery Red",
                "purchase_date": delivery_a - timedelta(days=7),
                "delivery_date": delivery_a,
                "odometer_at_delivery": 12,
                "estimated_daily_km": 80.0,
                "ownership_stage": OwnershipStage.service_due,
                "warranty_expiry_date": delivery_a + timedelta(days=365 * 2),
                "warranty_distance_km": 40000,
                "loan_amount": 780000,
                "loan_outstanding": 412000,
            },
        )

        delivery_b = delivery_a
        v_b, _ = await get_or_create(
            session, Vehicle,
            {"vin": "MA3FJEB1S00234567"},
            {
                "tenant_id": t1.id,
                "customer_id": cust_b.id,
                "vehicle_model_id": vm_swift.id,
                "reg_number": "DL 02 CD 5678",
                "color": "Pearl Arctic White",
                "purchase_date": delivery_b - timedelta(days=7),
                "delivery_date": delivery_b,
                "odometer_at_delivery": 5,
                "estimated_daily_km": 12.0,
                "ownership_stage": OwnershipStage.service_due,
                "warranty_expiry_date": delivery_b + timedelta(days=365 * 2),
                "warranty_distance_km": 40000,
            },
        )

        # 10 more vehicles â€” VINs capped at 17 chars (VARCHAR(17) limit)
        OTHER_VEHICLES = [
            ("TATA1234NEXON0001", vm_map["Tata:Nexon:2022"], "MH 01 EF 1111", "Daytona Grey"),
            ("HONDA1234CITY0002", vm_map["Honda:City:2022"], "MH 02 GH 2222", "Platinum White"),
            ("HYU12345I2000003", vm_map["Hyundai:i20:2021"], "DL 03 IJ 3333", "Polar White"),
            ("MARUTIBALENO00004", vm_map["Maruti Suzuki:Baleno:2023"], "DL 04 KL 4444", "Grandeur Grey"),
            ("KIA1234SELTOS0005", vm_map["Kia:Seltos:2023"], "MH 05 MN 5555", "Gravity Grey"),
            ("TATA1234ALTROZ006", vm_map["Tata:Altroz:2022"], "MH 06 OP 6666", "Avenue White"),
            ("MARUTISWIFT000007", vm_map["Maruti Suzuki:Swift:2023"], "DL 07 QR 7777", "Magma Grey"),
            ("HYUNDAICRETA00008", vm_map["Hyundai:Creta:2023"], "DL 08 ST 8888", "Typhoon Silver"),
            ("HONDACITY0000009", vm_map["Honda:City:2022"], "MH 09 UV 9999", "Golden Brown"),
            ("TATA12345NEXON010", vm_map["Tata:Nexon:2022"], "MH 10 WX 1010", "Flame Red"),
        ]

        # Two of the background owners drifted off. The at-risk figure is the
        # one number a loyalty product is judged on, and with every seeded owner
        # having been in within the year it opened to an empty list. These two
        # carry the history of somebody who stopped coming — an older car, and a
        # last visit well over a year back. Arjun and Priya are left alone,
        # because the warranty and home-layout contrasts are built on them.
        #
        # seed_ros puts an owner's newest visit nine months after delivery, so
        # the delivery date is set that much further back again.
        LAPSED_MONTHS = {6: 20, 8: 31}  # index in OTHER_OWNERS -> months since

        vehicles_other = []
        for i, (vin, vm, reg, color) in enumerate(OTHER_VEHICLES):
            if i in LAPSED_MONTHS:
                delivery = TODAY - timedelta(days=LAPSED_MONTHS[i] * 30 + 270)
            else:
                delivery = TODAY - timedelta(days=200 + i * 30)
            v, _ = await get_or_create(
                session, Vehicle,
                {"vin": vin},
                {
                    "tenant_id": t1.id,
                    "customer_id": other_customers[i].id,
                    "vehicle_model_id": vm.id,
                    "reg_number": reg,
                    "color": color,
                    "delivery_date": delivery,
                    "purchase_date": delivery - timedelta(days=7),
                    "odometer_at_delivery": 10,
                    "estimated_daily_km": 20.0 + i * 3,
                    "ownership_stage": OwnershipStage.routine,
                    "warranty_expiry_date": delivery + timedelta(days=365 * 2),
                    "warranty_distance_km": 40000,
                },
            )
            vehicles_other.append(v)

        print("Seeding deals...")
        salesperson = staff_map["ravi.kumar@prestige.in"]

        deal_a, _ = await get_or_create(
            session, Deal,
            {"vehicle_id": v_a.id},
            {
                "tenant_id": t1.id,
                "customer_id": cust_a.id,
                "salesperson_id": salesperson.id,
                "sale_price": 1150000,
            }
        )
        deal_b, _ = await get_or_create(
            session, Deal,
            {"vehicle_id": v_b.id},
            {
                "tenant_id": t1.id,
                "customer_id": cust_b.id,
                "salesperson_id": salesperson.id,
                "sale_price": 650000,
            }
        )

        print("Seeding repair orders...")

        async def seed_ros(vehicle, store, tenant_id, delivery, count=4):
            for i in range(count):
                months_ago = (count - i) * 3
                svc_date = delivery + timedelta(days=months_ago * 30)
                if svc_date > TODAY:
                    continue
                ro_num = f"RO-{str(vehicle.id)[:8].upper()}-{i+1:03d}"
                ro, _ = await get_or_create(
                    session, RepairOrder,
                    {"ro_number": ro_num},
                    {
                        "tenant_id": tenant_id,
                        "vehicle_id": vehicle.id,
                        "store_id": store.id,
                        "status": RepairOrderStatus.closed,
                        "service_type": ServiceType.routine,
                        "open_date": svc_date,
                        "close_date": svc_date + timedelta(days=1),
                        "odometer_in": vehicle.odometer_at_delivery + int(vehicle.estimated_daily_km * months_ago * 30),
                        "total_amount": 3500 + i * 500,
                        "notes": f"Routine service #{i+1}. Oil change, filter, inspection.",
                    },
                )

        await seed_ros(v_a, s1, t1.id, delivery_a)
        await seed_ros(v_b, s1, t1.id, delivery_b)
        for i, v in enumerate(vehicles_other):
            # The car's own delivery date, so a lapsed owner's visits really do
            # stop where their history says they stop.
            await seed_ros(v, s1, t1.id, v.delivery_date, count=3)

        print("Seeding documents...")
        for vehicle, customer, tenant_id in [
            (v_a, cust_a, t1.id), (v_b, cust_b, t1.id)
        ]:
            await get_or_create(
                session, Document,
                {"vehicle_id": vehicle.id, "doc_type": DocType.registration},
                {
                    "tenant_id": tenant_id,
                    "customer_id": customer.id,
                    "original_filename": "RC_Certificate.pdf",
                    "expires_at": TODAY + timedelta(days=365 * 10),
                },
            )
            await get_or_create(
                session, Document,
                {"vehicle_id": vehicle.id, "doc_type": DocType.insurance},
                {
                    "tenant_id": tenant_id,
                    "customer_id": customer.id,
                    "original_filename": "Insurance_Policy.pdf",
                    "expires_at": TODAY + timedelta(days=365),
                },
            )

        print("Seeding workshop slots...")
        for day_offset in range(30):
            slot_date = TODAY + timedelta(days=day_offset + 1)
            if slot_date.weekday() == 6:  # skip Sunday
                continue
            for hour in [9, 10, 11, 14, 15, 16]:
                slot_time_val = time(hour, 0)
                existing = await session.execute(
                    select(WorkshopSlot).where(
                        WorkshopSlot.store_id == s1.id,
                        WorkshopSlot.slot_date == slot_date,
                        WorkshopSlot.slot_time == slot_time_val,
                    )
                )
                if not existing.scalar_one_or_none():
                    session.add(WorkshopSlot(
                        store_id=s1.id,
                        slot_date=slot_date,
                        slot_time=slot_time_val,
                        duration_minutes=60,
                        is_available=True,
                    ))

        await session.commit()
        print("\nâœ… Seed complete!")
        print(f"   Tenants: 2, Stores: 3, Staff: 18")
        print(f"   Owner A: arjun.sharma@demo.in / Demo@1234")
        print(f"   Owner B: priya.mehta@demo.in / Demo@1234")
        print(f"   Staff admin: rahul.sharma@prestige.in / Orkion@123")
        print(f"   Workshop slots: next 30 days seeded for Prestige Delhi")


if __name__ == "__main__":
    asyncio.run(seed())



