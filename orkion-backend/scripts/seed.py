"""
Minimal seed script for ORKION Phase 1 demo.
Idempotent — safe to run multiple times.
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
            {"name": "Prestige Delhi", "tenant_id": t1.id},
            {"address": "12 Connaught Place, New Delhi", "city": "Delhi"},
        )
        s2, _ = await get_or_create(
            session, Store,
            {"name": "Prestige Mumbai", "tenant_id": t1.id},
            {"address": "88 Bandra Kurla Complex, Mumbai", "city": "Mumbai"},
        )
        s3, _ = await get_or_create(
            session, Store,
            {"name": "Metro Bangalore", "tenant_id": t2.id},
            {"address": "45 MG Road, Bangalore", "city": "Bangalore"},
        )

        print("Seeding staff...")
        STAFF = [
            # Prestige Delhi
            ("Rahul Sharma", "rahul.sharma@prestige.in", StaffRole.dealer_admin, t1.id, s1.id),
            ("Anjali Singh", "anjali.singh@prestige.in", StaffRole.service_manager, t1.id, s1.id),
            ("Vikram Patel", "vikram.patel@prestige.in", StaffRole.service_advisor, t1.id, s1.id),
            ("Pooja Nair", "pooja.nair@prestige.in", StaffRole.service_advisor, t1.id, s1.id),
            ("Ravi Kumar", "ravi.kumar@prestige.in", StaffRole.salesperson, t1.id, s1.id),
            ("Sneha Gupta", "sneha.gupta@prestige.in", StaffRole.salesperson, t1.id, s1.id),
            ("Amit Joshi", "amit.joshi@prestige.in", StaffRole.bdc_agent, t1.id, s1.id),
            # Prestige Mumbai
            ("Priya Desai", "priya.desai@prestige.in", StaffRole.dealer_admin, t1.id, s2.id),
            ("Suresh Iyer", "suresh.iyer@prestige.in", StaffRole.service_manager, t1.id, s2.id),
            ("Meena Pillai", "meena.pillai@prestige.in", StaffRole.service_advisor, t1.id, s2.id),
            ("Karan Mehta", "karan.mehta@prestige.in", StaffRole.salesperson, t1.id, s2.id),
            ("Divya Rao", "divya.rao@prestige.in", StaffRole.bdc_agent, t1.id, s2.id),
            # Metro Bangalore
            ("Girish Nair", "girish.nair@metro.in", StaffRole.dealer_admin, t2.id, s3.id),
            ("Lakshmi Reddy", "lakshmi.reddy@metro.in", StaffRole.service_manager, t2.id, s3.id),
            ("Chetan Verma", "chetan.verma@metro.in", StaffRole.service_advisor, t2.id, s3.id),
            ("Nisha Kulkarni", "nisha.kulkarni@metro.in", StaffRole.salesperson, t2.id, s3.id),
            ("Arun Saxena", "arun.saxena@metro.in", StaffRole.bdc_agent, t2.id, s3.id),
            ("Deepak Tiwari", "deepak.tiwari@metro.in", StaffRole.service_advisor, t2.id, s3.id),
        ]
        staff_map = {}
        for name, email, role, tid, sid in STAFF:
            su, _ = await get_or_create(
                session, StaffUser,
                {"email": email},
                {
                    "full_name": name,
                    "role": role,
                    "tenant_id": tid,
                    "store_id": sid,
                    "hashed_password": hash_password("Orkion@123"),
                },
            )
            staff_map[email] = su

        print("Seeding vehicle models...")
        MODELS = [
            ("Hyundai", "Creta", "SX(O)", 2023, FuelType.petrol, Transmission.automatic),
            ("Maruti Suzuki", "Swift", "ZXi+", 2023, FuelType.petrol, Transmission.manual),
            ("Tata", "Nexon", "XZ+ Dark", 2022, FuelType.diesel, Transmission.manual),
            ("Honda", "City", "ZX CVT", 2022, FuelType.petrol, Transmission.automatic),
            ("Hyundai", "i20", "Asta(O)", 2021, FuelType.petrol, Transmission.automatic),
            ("Maruti Suzuki", "Baleno", "Alpha", 2023, FuelType.petrol, Transmission.automatic),
            ("Kia", "Seltos", "GTX+ DCT", 2023, FuelType.petrol, Transmission.automatic),
            ("Tata", "Altroz", "XZ+", 2022, FuelType.petrol, Transmission.manual),
        ]
        vm_map = {}
        for make, model, variant, year, fuel, trans in MODELS:
            key = f"{make}:{model}:{year}"
            vm, _ = await get_or_create(
                session, VehicleModel,
                {"make": make, "model": model, "year": year},
                {"variant": variant, "fuel_type": fuel, "transmission": trans},
            )
            vm_map[key] = vm

        print("Seeding owners...")

        # Owner A — Arjun Sharma (highway, 80 km/day)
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
                "preferred_language": "en",
                "marketing_consent": True,
                "service_consent": True,
            },
        )

        # Owner B — Priya Mehta (city, 12 km/day)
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

        delivery_a = TODAY - timedelta(days=430)  # ~14 months ago
        v_a, _ = await get_or_create(
            session, Vehicle,
            {"vin": "MALA241BSPM123456"},
            {
                "tenant_id": t1.id,
                "customer_id": cust_a.id,
                "vehicle_model_id": vm_creta.id,
                "reg_number": "DL 01 AB 1234",
                "color": "Fiery Red",
                "purchase_date": delivery_a - timedelta(days=7),
                "delivery_date": delivery_a,
                "odometer_at_delivery": 12,
                "estimated_daily_km": 80.0,
                "ownership_stage": OwnershipStage.service_due,
                "warranty_expiry_date": delivery_a + timedelta(days=365 * 3),
                "warranty_distance_km": 100000,
            },
        )

        delivery_b = TODAY - timedelta(days=490)  # ~16 months ago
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

        # 10 more vehicles for other customers
        OTHER_VEHICLES = [
            ("TATA12345NEXON0001", vm_map["Tata:Nexon:2022"], "MH 01 EF 1111", "Daytona Grey"),
            ("HONDA12345CITY0002", vm_map["Honda:City:2022"], "MH 02 GH 2222", "Platinum White"),
            ("HYU12345I200000003", vm_map["Hyundai:i20:2021"], "DL 03 IJ 3333", "Polar White"),
            ("MARUTIBALENO00004", vm_map["Maruti Suzuki:Baleno:2023"], "DL 04 KL 4444", "Grandeur Grey"),
            ("KIA12345SELTOS0005", vm_map["Kia:Seltos:2023"], "MH 05 MN 5555", "Gravity Grey"),
            ("TATA12345ALTROZ006", vm_map["Tata:Altroz:2022"], "MH 06 OP 6666", "Avenue White"),
            ("MARUTISWIFT000007", vm_map["Maruti Suzuki:Swift:2023"], "DL 07 QR 7777", "Magma Grey"),
            ("HYUNDAICRETA00008", vm_map["Hyundai:Creta:2023"], "DL 08 ST 8888", "Typhoon Silver"),
            ("HONDACITY0000009", vm_map["Honda:City:2022"], "MH 09 UV 9999", "Golden Brown"),
            ("TATA12345NEXON010", vm_map["Tata:Nexon:2022"], "MH 10 WX 1010", "Flame Red"),
        ]

        vehicles_other = []
        for i, (vin, vm, reg, color) in enumerate(OTHER_VEHICLES):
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
        await get_or_create(
            session, Deal,
            {"vehicle_id": v_a.id},
            {
                "tenant_id": t1.id,
                "customer_id": cust_a.id,
                "salesperson_id": salesperson.id,
                "sale_date": delivery_a - timedelta(days=7),
                "sale_price": 1650000,
                "loan_amount": 1200000,
                "loan_outstanding": 950000,
            },
        )
        await get_or_create(
            session, Deal,
            {"vehicle_id": v_b.id},
            {
                "tenant_id": t1.id,
                "customer_id": cust_b.id,
                "salesperson_id": salesperson.id,
                "sale_date": delivery_b - timedelta(days=7),
                "sale_price": 870000,
                "loan_amount": 600000,
                "loan_outstanding": 420000,
            },
        )

        print("Seeding repair orders...")

        async def seed_ros(vehicle, store, tenant_id, delivery, count=5):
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
            delivery_v = TODAY - timedelta(days=200 + i * 30)
            await seed_ros(v, s1, t1.id, delivery_v, count=3)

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
                    "expires_at": TODAY + timedelta(days=180),
                },
            )

        print("Seeding workshop slots...")
        slot_times = [
            time(9, 0), time(10, 0), time(11, 0), time(12, 0),
            time(14, 0), time(15, 0), time(16, 0), time(17, 0),
        ]
        for day_offset in range(30):
            slot_date = TODAY + timedelta(days=day_offset + 1)
            if slot_date.weekday() == 6:  # skip Sunday
                continue
            for slot_time_val in slot_times:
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
        print("\n✅ Seed complete!")
        print(f"   Tenants: 2, Stores: 3, Staff: 18")
        print(f"   Owner A: arjun.sharma@demo.in / Demo@1234")
        print(f"   Owner B: priya.mehta@demo.in / Demo@1234")
        print(f"   Staff admin: rahul.sharma@prestige.in / Orkion@123")
        print(f"   Workshop slots: next 30 days seeded for Prestige Delhi")


if __name__ == "__main__":
    asyncio.run(seed())
