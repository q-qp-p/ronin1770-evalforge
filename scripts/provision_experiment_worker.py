"""Provision or validate a tenant's experiment worker identity.

Usage: python -m scripts.provision_experiment_worker TENANT_UUID
"""

import argparse
import logging
from uuid import UUID

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from app.core.config import get_settings
from app.tenancy.experiment_worker_provisioning import provision_experiment_worker

LOGGER = logging.getLogger(__name__)


def provision(tenant_id: UUID) -> None:
    engine = create_engine(get_settings().migration_database_url, poolclass=NullPool)
    try:
        with Session(engine) as session:
            session.execute(text("SET LOCAL ROLE evalforge_owner"))
            provision_experiment_worker(session, tenant_id)
            session.commit()
        LOGGER.info("event=experiment_worker_provisioned tenant=%s", tenant_id)
    finally:
        engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tenant_id", type=UUID)
    args = parser.parse_args()
    provision(args.tenant_id)


if __name__ == "__main__":
    main()
