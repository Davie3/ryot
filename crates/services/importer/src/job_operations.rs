use std::{path::Path, sync::Arc};

use anyhow::{Result, anyhow, ensure};
use background_models::{ApplicationJob, SingleApplicationJob};
use chrono::Utc;
use common_utils::{get_temporary_uploads_directory, ryot_log, temporary_upload_prefix};
use database_models::{import_report, prelude::ImportReport};
use media_models::DeployImportJobInput;
use sea_orm::{ActiveModelTrait, ActiveValue, ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use supporting_service::SupportingService;

pub(super) fn validate_import_files(
    paths: &[String],
    user_id: &str,
    ss: &SupportingService,
) -> Result<()> {
    if paths.is_empty() {
        return Ok(());
    }
    let prefix = temporary_upload_prefix(user_id);
    let max_bytes = ss.config.server.max_file_size_mb as u64 * 1024 * 1024;
    let directory = get_temporary_uploads_directory();
    let invalid = || anyhow!("Invalid import upload");
    ensure!(
        directory
            .symlink_metadata()
            .map_err(|_| invalid())?
            .is_dir(),
        invalid()
    );
    let directory = directory.canonicalize().map_err(|_| invalid())?;
    for path in paths {
        let path = Path::new(path);
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(invalid)?;
        ensure!(
            name.starts_with(&prefix) && path.as_os_str() == directory.join(name).as_os_str(),
            invalid()
        );
        let metadata = path.symlink_metadata().map_err(|_| invalid())?;
        ensure!(metadata.is_file() && metadata.len() <= max_bytes, invalid());
    }
    Ok(())
}

pub async fn deploy_import_job(
    ss: &Arc<SupportingService>,
    user_id: String,
    input: DeployImportJobInput,
) -> Result<bool> {
    validate_import_files(&input.uploaded_file_paths(), &user_id, ss)?;
    let queued_at = Utc::now();
    let report = import_report::ActiveModel {
        progress: ActiveValue::Set(None),
        source: ActiveValue::Set(input.source),
        started_on: ActiveValue::Set(queued_at),
        user_id: ActiveValue::Set(user_id.clone()),
        estimated_finish_time: ActiveValue::Set(queued_at),
        ..Default::default()
    }
    .insert(&ss.db)
    .await?;
    let job =
        SingleApplicationJob::ImportFromExternalSource(user_id, report.id.clone(), Box::new(input));
    if let Err(error) = ss
        .perform_application_job(ApplicationJob::Single(job))
        .await
    {
        // Without a job the report would stay queued until the next restart.
        ImportReport::delete_by_id(report.id).exec(&ss.db).await?;
        return Err(error);
    }
    ryot_log!(debug, "Deployed import job");
    Ok(true)
}

pub async fn user_import_reports(
    ss: &Arc<SupportingService>,
    user_id: String,
) -> Result<Vec<import_report::Model>> {
    let reports = ImportReport::find()
        .filter(import_report::Column::UserId.eq(user_id))
        .order_by_desc(import_report::Column::StartedOn)
        .all(&ss.db)
        .await?;
    Ok(reports)
}

pub async fn delete_user_import_report(
    ss: &Arc<SupportingService>,
    user_id: String,
    import_report_id: String,
) -> Result<bool> {
    let report = ImportReport::find_by_id(import_report_id.clone())
        .one(&ss.db)
        .await?
        .ok_or(anyhow!("Import report does not exist"))?;

    if report.user_id != user_id {
        return Err(anyhow!(
            "You do not have permission to delete this import report"
        ));
    }

    if report.was_success.is_none() {
        return Err(anyhow!("Cannot delete an import that is still in progress"));
    }

    ImportReport::delete_by_id(import_report_id)
        .exec(&ss.db)
        .await?;

    ryot_log!(debug, "Deleted import report");
    Ok(true)
}
