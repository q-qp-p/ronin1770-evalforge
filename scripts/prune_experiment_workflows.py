# ruff: noqa: E501
"""Prune expired P4-03 operation responses and workflow tombstones.

Run daily with the migration database login. Without --apply, print counts only.
"""

import argparse

from sqlalchemy import text

from app.core.config import get_settings
from app.db.session import create_database_engine


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    engine = create_database_engine(get_settings().migration_database_url)
    with engine.begin() as connection:
        connection.execute(text("SET LOCAL ROLE evalforge_owner"))
        counts = connection.execute(
            text("""
            SELECT
              (SELECT count(*) FROM evalforge.experiment_operations WHERE expires_at < now()),
              (SELECT count(*) FROM evalforge.experiment_workflows WHERE expires_at < now())
        """)
        ).one()
        if args.apply:
            connection.execute(
                text(
                    "DELETE FROM evalforge.experiment_operations WHERE expires_at < now()"
                )
            )
            connection.execute(
                text(
                    "DELETE FROM evalforge.experiment_workflows WHERE expires_at < now()"
                )
            )
        print(
            f"expired operations={counts[0]} workflows={counts[1]} applied={args.apply}"
        )
    engine.dispose()


if __name__ == "__main__":
    main()
